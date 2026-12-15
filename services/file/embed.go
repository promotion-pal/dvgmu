package file

import "embed"

//go:embed db/migrations docs/*.docx
var Assets embed.FS
