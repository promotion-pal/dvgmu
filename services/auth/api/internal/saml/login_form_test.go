package saml

import (
	"encoding/json"
	"html"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestRenderReactLoginPreservesSAMLFieldsSafely(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte(`<div id="root" data-auth-bootstrap="{{.Bootstrap}}"></div>`), 0o600); err != nil {
		t.Fatal(err)
	}

	rec := httptest.NewRecorder()
	err := renderReactLogin(rec, loginFormData{
		FormURL:     "https://auth.fesmu.ru/saml/idp/sso",
		SAMLRequest: "c2FtbC1yZXF1ZXN0",
		RelayState:  `"><script>alert(1)</script>`,
		WebDir:      dir,
	})
	if err != nil {
		t.Fatal(err)
	}

	raw := rec.Body.String()
	match := regexp.MustCompile(`data-auth-bootstrap="([^"]*)"`).FindStringSubmatch(raw)
	if len(match) != 2 {
		t.Fatalf("bootstrap attribute missing: %s", raw)
	}
	var bootstrap map[string]string
	if err := json.Unmarshal([]byte(html.UnescapeString(match[1])), &bootstrap); err != nil {
		t.Fatalf("decode bootstrap: %v; attribute=%s", err, match[1])
	}
	if bootstrap["formUrl"] != "https://auth.fesmu.ru/saml/idp/sso" || bootstrap["samlRequest"] != "c2FtbC1yZXF1ZXN0" || bootstrap["relayState"] != `"><script>alert(1)</script>` {
		t.Fatalf("bootstrap values not preserved: %#v", bootstrap)
	}
	if strings.Contains(raw, `<script>alert(1)</script>`) {
		t.Fatalf("untrusted RelayState was not HTML-escaped: %s", raw)
	}
}
