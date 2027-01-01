package services

import (
	"bufio"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"os"
	"os/exec"
	"time"
)

// MP4MuxerService combines separate adaptive video + audio tracks into a single
// playable MP4 file. It uses ffmpeg when installed on the host, and falls back
// to a zero-dependency pure-Go fragmented MP4 (ISO BMFF / CMAF) muxer so HD
// YouTube downloads (1080p/720p/480p/360p MP4 + AAC audio) work out of the box.
type MP4MuxerService struct {
	mediaTools *MediaToolService
}

// NewMP4MuxerService constructs an MP4MuxerService.
func NewMP4MuxerService(tools ...*MediaToolService) *MP4MuxerService {
	var t *MediaToolService
	if len(tools) > 0 {
		t = tools[0]
	}
	return &MP4MuxerService{mediaTools: t}
}

func (m *MP4MuxerService) findFFmpeg() string {
	if m.mediaTools != nil {
		if p := m.mediaTools.FindFFmpeg(); p != "" {
			return p
		}
	}
	p, err := exec.LookPath("ffmpeg")
	if err != nil {
		return ""
	}
	return p
}

// HasFFmpeg reports whether ffmpeg is available on the system.
func (m *MP4MuxerService) HasFFmpeg() bool {
	return m.findFFmpeg() != ""
}

// Mux combines videoPath and audioPath into outputPath without re-encoding.
func (m *MP4MuxerService) Mux(videoPath, audioPath, outputPath string) error {
	if ffmpegPath := m.findFFmpeg(); ffmpegPath != "" {
		for _, extraIn := range [][]string{{}, {"-fflags", "+genpts+discardcorrupt"}} {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			args := append([]string{"-nostdin", "-y"}, extraIn...)
			args = append(args,
				"-i", videoPath,
				"-i", audioPath,
				"-map", "0:v:0",
				"-map", "1:a:0",
				"-c", "copy",
				"-movflags", "+faststart",
				outputPath,
			)
			cmd := exec.CommandContext(ctx, ffmpegPath, args...)
			hideConsoleWindow(cmd)
			out, err := cmd.CombinedOutput()
			cancel()
			if err == nil {
				if info, stErr := os.Stat(outputPath); stErr == nil && info.Size() > 1024 {
					return nil
				}
			}
			_ = out
			_ = os.Remove(outputPath)
		}
	}
	return m.muxFragmentedMP4(videoPath, audioPath, outputPath)
}

type mp4Box struct {
	typ     string
	offset  int64
	size    int64
	hdrSize int64
}

type mp4Frag struct {
	moof       []byte
	mdatOffset int64
	mdatSize   int64
	decodeSec  float64
	isAudio    bool
}

type parsedFMP4 struct {
	ftyp      []byte
	mvhd      []byte
	trak      []byte
	trex      []byte
	mehd      []byte
	timescale uint32
	frags     []mp4Frag
}

// muxFragmentedMP4 interleaves video (track 1) and audio (track 2) fMP4 streams
// directly in pure Go, streaming mdat payloads without buffering large files in RAM.
func (m *MP4MuxerService) muxFragmentedMP4(videoPath, audioPath, outputPath string) error {
	vf, err := os.Open(videoPath)
	if err != nil {
		return fmt.Errorf("open video stream: %w", err)
	}
	defer vf.Close()

	af, err := os.Open(audioPath)
	if err != nil {
		return fmt.Errorf("open audio stream: %w", err)
	}
	defer af.Close()

	vParsed, err := parseFMP4File(vf, false)
	if err != nil {
		return fmt.Errorf("parse video fMP4: %w", err)
	}
	aParsed, err := parseFMP4File(af, true)
	if err != nil {
		return fmt.Errorf("parse audio fMP4: %w", err)
	}

	if len(vParsed.trak) == 0 || len(aParsed.trak) == 0 {
		return fmt.Errorf("missing trak box in video or audio stream")
	}

	// Patch IDs cleanly: Video = Track 1, Audio = Track 2
	mvhd := cloneBytes(vParsed.mvhd)
	patchMVHDNextTrackID(mvhd, 3)

	vTrak := cloneBytes(vParsed.trak)
	patchTrakID(vTrak, 1)

	aTrak := cloneBytes(aParsed.trak)
	patchTrakID(aTrak, 2)

	var mvexChildren []byte
	if len(vParsed.mehd) > 0 {
		mvexChildren = append(mvexChildren, vParsed.mehd...)
	}
	if len(vParsed.trex) > 0 {
		vt := cloneBytes(vParsed.trex)
		patchFullBoxUint32At(vt, 12, 1)
		mvexChildren = append(mvexChildren, vt...)
	} else {
		mvexChildren = append(mvexChildren, buildDefaultTrex(1)...)
	}
	if len(aParsed.trex) > 0 {
		at := cloneBytes(aParsed.trex)
		patchFullBoxUint32At(at, 12, 2)
		mvexChildren = append(mvexChildren, at...)
	} else {
		mvexChildren = append(mvexChildren, buildDefaultTrex(2)...)
	}
	mvex := wrapBox("mvex", mvexChildren)

	var moovBody []byte
	moovBody = append(moovBody, mvhd...)
	moovBody = append(moovBody, vTrak...)
	moovBody = append(moovBody, aTrak...)
	moovBody = append(moovBody, mvex...)
	moov := wrapBox("moov", moovBody)

	outFile, err := os.Create(outputPath)
	if err != nil {
		return fmt.Errorf("create output mp4: %w", err)
	}
	bw := bufio.NewWriterSize(outFile, 256*1024)

	writeAll := func(b []byte) error {
		_, werr := bw.Write(b)
		return werr
	}

	ftyp := vParsed.ftyp
	if len(ftyp) == 0 {
		ftyp = buildDefaultFtyp()
	}
	if err := writeAll(ftyp); err != nil {
		_ = outFile.Close()
		return err
	}
	if err := writeAll(moov); err != nil {
		_ = outFile.Close()
		return err
	}

	// Merge-interleave video & audio fragments by decode timestamp so playback & seeking stay smooth
	vi, ai := 0, 0
	var seqNum uint32 = 1
	copyBuf := make([]byte, 64*1024)

	writeFrag := func(src *os.File, frag mp4Frag, trackID uint32) error {
		moofCopy := cloneBytes(frag.moof)
		patchMoof(moofCopy, seqNum, trackID)
		seqNum++

		if err := writeAll(moofCopy); err != nil {
			return err
		}
		if _, err := src.Seek(frag.mdatOffset, io.SeekStart); err != nil {
			return err
		}
		if _, err := io.CopyBuffer(bw, io.LimitReader(src, frag.mdatSize), copyBuf); err != nil {
			return err
		}
		return nil
	}

	for vi < len(vParsed.frags) || ai < len(aParsed.frags) {
		pickAudio := false
		if vi >= len(vParsed.frags) {
			pickAudio = true
		} else if ai < len(aParsed.frags) && aParsed.frags[ai].decodeSec < vParsed.frags[vi].decodeSec {
			pickAudio = true
		}

		if pickAudio {
			if err := writeFrag(af, aParsed.frags[ai], 2); err != nil {
				_ = outFile.Close()
				return err
			}
			ai++
		} else {
			if err := writeFrag(vf, vParsed.frags[vi], 1); err != nil {
				_ = outFile.Close()
				return err
			}
			vi++
		}
	}

	if err := bw.Flush(); err != nil {
		_ = outFile.Close()
		return err
	}
	return outFile.Close()
}

func parseFMP4File(f *os.File, isAudio bool) (*parsedFMP4, error) {
	stat, err := f.Stat()
	if err != nil {
		return nil, err
	}
	fileSize := stat.Size()
	res := &parsedFMP4{timescale: 1000}

	var pos int64
	var pendingMoof []byte
	var pendingDecode uint64

	for pos+8 <= fileSize {
		box, err := readBoxHeader(f, pos, fileSize)
		if err != nil {
			return nil, err
		}
		if box.size < box.hdrSize || pos+box.size > fileSize {
			break
		}

		switch box.typ {
		case "ftyp":
			res.ftyp, err = readSlice(f, box.offset, box.size)
			if err != nil {
				return nil, err
			}
		case "moov":
			moovBytes, err := readSlice(f, box.offset, box.size)
			if err != nil {
				return nil, err
			}
			parseMoovBoxes(moovBytes[box.hdrSize:], res)
		case "moof":
			pendingMoof, err = readSlice(f, box.offset, box.size)
			if err != nil {
				return nil, err
			}
			pendingDecode = extractMoofDecodeTime(pendingMoof)
		case "mdat":
			if len(pendingMoof) > 0 {
				ts := res.timescale
				if ts == 0 {
					ts = 1000
				}
				res.frags = append(res.frags, mp4Frag{
					moof:       pendingMoof,
					mdatOffset: box.offset,
					mdatSize:   box.size,
					decodeSec:  float64(pendingDecode) / float64(ts),
					isAudio:    isAudio,
				})
				pendingMoof = nil
			}
		}

		pos += box.size
	}

	if len(res.frags) == 0 {
		return nil, fmt.Errorf("stream is not fragmented MP4 (no moof/mdat fragments found)")
	}
	return res, nil
}

func readBoxHeader(f *os.File, offset, fileSize int64) (mp4Box, error) {
	var hdr [16]byte
	n, err := f.ReadAt(hdr[:8], offset)
	if err != nil && err != io.EOF {
		return mp4Box{}, err
	}
	if n < 8 {
		return mp4Box{}, io.ErrUnexpectedEOF
	}
	sz := int64(binary.BigEndian.Uint32(hdr[0:4]))
	typ := string(hdr[4:8])
	hdrSize := int64(8)

	if sz == 1 {
		if _, err := f.ReadAt(hdr[8:16], offset+8); err != nil {
			return mp4Box{}, err
		}
		sz = int64(binary.BigEndian.Uint64(hdr[8:16]))
		hdrSize = 16
	} else if sz == 0 {
		sz = fileSize - offset
	}
	return mp4Box{typ: typ, offset: offset, size: sz, hdrSize: hdrSize}, nil
}

func readSlice(f *os.File, offset, size int64) ([]byte, error) {
	buf := make([]byte, size)
	_, err := f.ReadAt(buf, offset)
	return buf, err
}

func iterBoxes(data []byte, fn func(typ string, raw []byte, hdrLen int)) {
	pos := 0
	for pos+8 <= len(data) {
		sz := int(binary.BigEndian.Uint32(data[pos : pos+4]))
		typ := string(data[pos+4 : pos+8])
		hdrLen := 8
		if sz == 1 && pos+16 <= len(data) {
			sz = int(binary.BigEndian.Uint64(data[pos+8 : pos+16]))
			hdrLen = 16
		} else if sz == 0 {
			sz = len(data) - pos
		}
		if sz < hdrLen || pos+sz > len(data) {
			break
		}
		fn(typ, data[pos:pos+sz], hdrLen)
		pos += sz
	}
}

func parseMoovBoxes(moovPayload []byte, out *parsedFMP4) {
	iterBoxes(moovPayload, func(typ string, raw []byte, hdrLen int) {
		switch typ {
		case "mvhd":
			out.mvhd = cloneBytes(raw)
		case "trak":
			out.trak = cloneBytes(raw)
			out.timescale = extractTrakTimescale(raw[hdrLen:])
		case "mvex":
			iterBoxes(raw[hdrLen:], func(ctyp string, craw []byte, _ int) {
				switch ctyp {
				case "trex":
					out.trex = cloneBytes(craw)
				case "mehd":
					out.mehd = cloneBytes(craw)
				}
			})
		}
	})
}

func extractTrakTimescale(trakPayload []byte) uint32 {
	var ts uint32 = 1000
	iterBoxes(trakPayload, func(typ string, raw []byte, hdrLen int) {
		if typ == "mdia" {
			iterBoxes(raw[hdrLen:], func(ctyp string, craw []byte, chdr int) {
				if ctyp == "mdhd" && len(craw) >= chdr+20 {
					ver := craw[chdr]
					if ver == 0 && len(craw) >= chdr+16 {
						ts = binary.BigEndian.Uint32(craw[chdr+12 : chdr+16])
					} else if ver == 1 && len(craw) >= chdr+24 {
						ts = binary.BigEndian.Uint32(craw[chdr+20 : chdr+24])
					}
				}
			})
		}
	})
	return ts
}

func extractMoofDecodeTime(moof []byte) uint64 {
	if len(moof) < 16 {
		return 0
	}
	var baseTime uint64
	iterBoxes(moof[8:], func(typ string, raw []byte, hdrLen int) {
		if typ == "traf" {
			iterBoxes(raw[hdrLen:], func(ctyp string, craw []byte, chdr int) {
				if ctyp == "tfdt" && len(craw) >= chdr+8 {
					ver := craw[chdr]
					if ver == 0 && len(craw) >= chdr+8 {
						baseTime = uint64(binary.BigEndian.Uint32(craw[chdr+4 : chdr+8]))
					} else if ver == 1 && len(craw) >= chdr+12 {
						baseTime = binary.BigEndian.Uint64(craw[chdr+4 : chdr+12])
					}
				}
			})
		}
	})
	return baseTime
}

func patchMVHDNextTrackID(mvhd []byte, nextID uint32) {
	if len(mvhd) < 108 {
		return
	}
	ver := mvhd[8]
	off := 8 + 4 + 92 // version 0: 104
	if ver == 1 {
		off = 8 + 4 + 104 // version 1: 116
	}
	if len(mvhd) >= off+4 {
		binary.BigEndian.PutUint32(mvhd[off:off+4], nextID)
	}
}

func patchTrakID(trak []byte, trackID uint32) {
	if len(trak) < 16 {
		return
	}
	iterBoxes(trak[8:], func(typ string, raw []byte, hdrLen int) {
		if typ == "tkhd" && len(raw) >= hdrLen+24 {
			ver := raw[hdrLen]
			off := hdrLen + 4 + 8 // version 0: after version/flags(4) + creation(4) + mod(4)
			if ver == 1 {
				off = hdrLen + 4 + 16 // version 1: after version/flags(4) + creation(8) + mod(8)
			}
			if len(raw) >= off+4 {
				binary.BigEndian.PutUint32(raw[off:off+4], trackID)
			}
		}
	})
}

func patchMoof(moof []byte, seqNum, trackID uint32) {
	if len(moof) < 16 {
		return
	}
	iterBoxes(moof[8:], func(typ string, raw []byte, hdrLen int) {
		switch typ {
		case "mfhd":
			patchFullBoxUint32At(raw, hdrLen+4, seqNum)
		case "traf":
			iterBoxes(raw[hdrLen:], func(ctyp string, craw []byte, chdr int) {
				if ctyp == "tfhd" {
					patchFullBoxUint32At(craw, chdr+4, trackID)
				}
			})
		}
	})
}

func patchFullBoxUint32At(box []byte, offset int, val uint32) {
	if len(box) >= offset+4 {
		binary.BigEndian.PutUint32(box[offset:offset+4], val)
	}
}

func wrapBox(typ string, payload []byte) []byte {
	out := make([]byte, 8+len(payload))
	binary.BigEndian.PutUint32(out[0:4], uint32(len(out)))
	copy(out[4:8], typ[:4])
	copy(out[8:], payload)
	return out
}

func buildDefaultTrex(trackID uint32) []byte {
	payload := make([]byte, 24)
	// version(1)+flags(3)=0, track_ID, default_sample_description_index=1
	binary.BigEndian.PutUint32(payload[4:8], trackID)
	binary.BigEndian.PutUint32(payload[8:12], 1)
	return wrapBox("trex", payload)
}

func buildDefaultFtyp() []byte {
	payload := []byte("iso5\x00\x00\x00\x01isomiso5dashmp41")
	return wrapBox("ftyp", payload)
}

func cloneBytes(b []byte) []byte {
	if len(b) == 0 {
		return nil
	}
	cp := make([]byte, len(b))
	copy(cp, b)
	return cp
}
