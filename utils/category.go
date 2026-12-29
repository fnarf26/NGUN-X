package utils

import (
	"path/filepath"
	"strings"

	"ngun-x/app/models"
)

// DefaultExtensionMap maps standard file extensions to IDM-style categories.
var DefaultExtensionMap = map[string]string{
	// Compressed
	"zip": "Compressed", "rar": "Compressed", "7z": "Compressed",
	"tar": "Compressed", "gz": "Compressed", "bz2": "Compressed",
	"xz": "Compressed", "tgz": "Compressed", "iso": "Compressed",
	"cab": "Compressed", "zst": "Compressed",
	// Documents
	"pdf": "Documents", "doc": "Documents", "docx": "Documents",
	"xls": "Documents", "xlsx": "Documents", "ppt": "Documents",
	"pptx": "Documents", "txt": "Documents", "md": "Documents",
	"csv": "Documents", "rtf": "Documents", "odt": "Documents",
	"epub": "Documents", "json": "Documents", "xml": "Documents",
	// Music
	"mp3": "Music", "wav": "Music", "flac": "Music",
	"aac": "Music", "ogg": "Music", "m4a": "Music",
	"wma": "Music", "opus": "Music", "aiff": "Music",
	// Programs
	"exe": "Programs", "msi": "Programs", "dmg": "Programs",
	"pkg": "Programs", "deb": "Programs", "rpm": "Programs",
	"appimage": "Programs", "apk": "Programs", "bat": "Programs",
	"sh": "Programs", "bin": "Programs", "jar": "Programs",
	"dll": "Programs",
	// Video
	"mp4": "Video", "mkv": "Video", "avi": "Video",
	"mov": "Video", "wmv": "Video", "flv": "Video",
	"webm": "Video", "m4v": "Video", "mpeg": "Video",
	"mpg": "Video", "3gp": "Video", "ts": "Video",
}

// DetectCategory resolves the category name for a filename using persisted categories first,
// then falling back to DefaultExtensionMap.
func DetectCategory(fileName string, categories []models.Category) string {
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(fileName)), ".")
	if ext == "" {
		return "General"
	}

	for _, cat := range categories {
		if cat.Extensions == "" {
			continue
		}
		for _, token := range strings.Split(cat.Extensions, ",") {
			if strings.TrimSpace(strings.ToLower(token)) == ext {
				return cat.Name
			}
		}
	}

	if cat, ok := DefaultExtensionMap[ext]; ok {
		return cat
	}
	return "General"
}
