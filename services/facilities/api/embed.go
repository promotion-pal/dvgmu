package facilities

import "embed"

//go:embed migrations
var MigrationsFS embed.FS

//go:embed building-1.json
var BuildingPlan []byte
