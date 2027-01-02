package services

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func makeFakeMPEGTS(packets int) []byte {
	buf := make([]byte, packets*188)
	for i := 0; i < packets; i++ {
		buf[i*188] = 0x47
		buf[i*188+1] = 0x40
		buf[i*188+2] = 0x11
	}
	return buf
}

func TestSanitizeHLSSegmentStripsDisguisedHeadersAndAlignsTS(t *testing.T) {
	tsPayload := makeFakeMPEGTS(6)

	// 1. Disguised 8 KB PNG/WebP/JSON junk header + 7 trailing garbage bytes
	prefix := append([]byte(`{"data":"obfuscated_cdn_prefix"}`), bytes.Repeat([]byte{0xAA}, 8192)...)
	raw := append(append(prefix, tsPayload...), []byte{0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07}...)

	got, err := sanitizeHLSSegment(raw)
	if err != nil {
		t.Fatalf("sanitizeHLSSegment returned unexpected error: %v", err)
	}
	if !bytes.Equal(got, tsPayload) {
		t.Fatalf("expected stripped & 188-byte aligned TS (%d bytes), got %d bytes (head=%x)", len(tsPayload), len(got), got[:min(8, len(got))])
	}

	// 2. Preserves ISO BMFF fMP4 segments untouched
	fmp4 := append([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'}, make([]byte, 512)...)
	gotFmp4, err := sanitizeHLSSegment(fmp4)
	if err != nil || !bytes.Equal(gotFmp4, fmp4) {
		t.Fatalf("expected fMP4 segment untouched, err=%v len=%d", err, len(gotFmp4))
	}

	// 3. Rejects HTML error page returned with HTTP 200
	if _, err := sanitizeHLSSegment([]byte("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>")); err == nil {
		t.Fatal("expected HTML error segment to be rejected")
	}
}

func TestParseM3U8AudioGroupAndByteRange(t *testing.T) {
	master := `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",DEFAULT=YES,URI="audio/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,AUDIO="aac"
video/720p.m3u8
`
	pl, err := ParseM3U8("https://cdn.example.com/v/master.m3u8?t=abc", master)
	if err != nil {
		t.Fatalf("ParseM3U8 master: %v", err)
	}
	if !pl.IsMaster || len(pl.Variants) != 1 {
		t.Fatalf("expected 1 variant, got %+v", pl)
	}
	wantAudio := "https://cdn.example.com/v/audio/index.m3u8?t=abc"
	if pl.Variants[0].AudioURL != wantAudio {
		t.Errorf("variant AudioURL = %q, want %q", pl.Variants[0].AudioURL, wantAudio)
	}

	media := `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
#EXT-X-BYTERANGE:1000@0
stream.mp4
#EXTINF:6.0,
#EXT-X-BYTERANGE:2000
stream.mp4
`
	mpl, err := ParseM3U8("https://cdn.example.com/v/720p.m3u8", media)
	if err != nil {
		t.Fatalf("ParseM3U8 media: %v", err)
	}
	if len(mpl.Segments) != 2 {
		t.Fatalf("expected 2 segments, got %d", len(mpl.Segments))
	}
	if !mpl.Segments[0].HasByteRange || mpl.Segments[0].ByteStart != 0 || mpl.Segments[0].ByteEnd != 999 {
		t.Errorf("unexpected seg 0 byte range: %+v", mpl.Segments[0])
	}
	if !mpl.Segments[1].HasByteRange || mpl.Segments[1].ByteStart != 1000 || mpl.Segments[1].ByteEnd != 2999 {
		t.Errorf("unexpected seg 1 byte range: %+v", mpl.Segments[1])
	}
}

func TestFetchHLSInitSegmentInheritsCrossHostParentQuery(t *testing.T) {
	fmp4Init := append([]byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '1'}, make([]byte, 64)...)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("t") != "secret_token" {
			http.Error(w, "401 Authorization Required", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(fmp4Init)
	}))
	defer srv.Close()

	pl := &hlsPlaylist{
		InitURL: srv.URL + "/cdn/cover.jpg",
	}
	cachePath := filepath.Join(t.TempDir(), "init.part")
	got, err := fetchHLSInitSegment(
		context.Background(), srv.Client(), pl,
		nil, "", "Mozilla/5.0", "https://z4.idlixku.com/", "t=secret_token&pm=browser",
		cachePath,
	)
	if err != nil {
		t.Fatalf("fetchHLSInitSegment failed: %v", err)
	}
	if !bytes.Equal(got, fmp4Init) {
		t.Fatalf("expected fMP4 init (%d bytes), got %d bytes", len(fmp4Init), len(got))
	}

	// Verify disguised JPEG prefix before ftyp is also stripped cleanly
	disguised := append([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F'}, fmp4Init...)
	cleaned, err := sanitizeHLSSegment(disguised)
	if err != nil {
		t.Fatalf("sanitizeHLSSegment disguised fMP4 failed: %v", err)
	}
	if !bytes.Equal(cleaned, fmp4Init) {
		t.Fatalf("expected disguised prefix stripped before ftyp, got len=%d", len(cleaned))
	}

	// Verify JPEG-wrapped opaque/custom-encrypted payload (no TS sync, no fMP4 boxes) fails fast instead of producing corrupt MJPEG MP4
	opaqueEncrypted := append([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01, 0xFF, 0xD9}, bytes.Repeat([]byte{0x5A, 0xC3, 0x91, 0x2F}, 2048)...)
	if _, err := sanitizeHLSSegment(opaqueEncrypted); err == nil {
		t.Fatal("expected custom-encrypted image-wrapped HLS segment to be rejected")
	}
}
