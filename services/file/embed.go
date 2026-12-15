package file

import "embed"

//go:embed db/migrations docs
var Assets embed.FS
