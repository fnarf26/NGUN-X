package utils

import (
	"fmt"
	"mime"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var invalidFileChars = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]`)

// ExtractFileName infers the best filename from Content-Disposition or URL path.
func ExtractFileName(rawURL, contentDisposition string) string {
	if contentDisposition != "" {
		if _, params, err := mime.ParseMediaType(contentDisposition); err == nil {
			if fn, ok := params["filename"]; ok && strings.TrimSpace(fn) != "" {
				return SanitizeFileName(fn)
			}
		}
		// Fallback manual parse for non-standard headers
		lower := strings.ToLower(contentDisposition)
		if idx := strings.Index(lower, "filename="); idx >= 0 {
			part := strings.TrimSpace(contentDisposition[idx+len("filename="):])
			part = strings.Trim(part, `"'`)
			if semi := strings.Index(part, ";"); semi >= 0 {
				part = strings.Trim(part[:semi], `"' `)
			}
			if part != "" {
				return SanitizeFileName(part)
			}
		}
	}

	if parsed, err := url.Parse(rawURL); err == nil {
		base := path.Base(parsed.Path)
		if decoded, err := url.PathUnescape(base); err == nil {
			base = decoded
		}
		if base != "" && base != "/" && base != "." {
			return SanitizeFileName(base)
		}
	}

	return fmt.Sprintf("download_%d.bin", time.Now().Unix())
}

// SanitizeFileName removes OS-unsafe filename characters across Windows & Linux.
func SanitizeFileName(name string) string {
	name = strings.TrimSpace(filepath.Base(name))
	name = invalidFileChars.ReplaceAllString(name, "_")
	name = strings.Trim(name, ". ")
	if name == "" {
		return fmt.Sprintf("download_%d.bin", time.Now().Unix())
	}
	if len(name) > 200 {
		ext := filepath.Ext(name)
		base := strings.TrimSuffix(name, ext)
		if len(base) > 200-len(ext) {
			base = base[:200-len(ext)]
		}
		name = base + ext
	}
	return name
}

// UniqueFilePath ensures we do not silently overwrite an existing file on disk.
func UniqueFilePath(dir, fileName string) (string, string) {
	fileName = SanitizeFileName(fileName)
	candidate := filepath.Join(dir, fileName)
	if !fileOrTempExists(candidate) {
		return candidate, fileName
	}

	ext := filepath.Ext(fileName)
	base := strings.TrimSuffix(fileName, ext)
	for i := 1; i <= 9999; i++ {
		nextName := fmt.Sprintf("%s (%d)%s", base, i, ext)
		nextPath := filepath.Join(dir, nextName)
		if !fileOrTempExists(nextPath) {
			return nextPath, nextName
		}
	}
	fallback := fmt.Sprintf("%s_%d%s", base, time.Now().Unix(), ext)
	return filepath.Join(dir, fallback), fallback
}

func fileOrTempExists(path string) bool {
	if _, err := os.Stat(path); err == nil {
		return true
	}
	if _, err := os.Stat(path + ".ngunx"); err == nil {
		return true
	}
	return false
}
