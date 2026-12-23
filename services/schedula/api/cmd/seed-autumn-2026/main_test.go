package main

import (
	"strings"
	"testing"
)

func TestApplyRequiresExplicitConnectionSettings(t *testing.T) {
	for _, key := range []string{"SCHEDULA_SEED_DSN", "PACKAGE_MDM"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv("SCHEDULA_SEED_DSN", "connect_timeout=5")
			t.Setenv("PACKAGE_MDM", "://invalid")
			t.Setenv(key, " \t\n")
			if err := run(true); err == nil || !strings.Contains(err.Error(), key) {
				t.Fatalf("expected missing %s, got %v", key, err)
			}
		})
	}
}
