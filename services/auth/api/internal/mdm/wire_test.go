package mdm

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

func TestWireUserID(t *testing.T) {
	for _, raw := range []string{`{"id":"42"}`, `{"id":42}`} {
		var u wireUser
		if err := json.Unmarshal([]byte(raw), &u); err != nil {
			t.Fatalf("%s: %v", raw, err)
		}
		if got := u.toUser("", nil).ID; got != 42 {
			t.Fatalf("%s: id = %d, want 42", raw, got)
		}
	}
	var u wireUser
	if err := json.Unmarshal([]byte(`{"uuid":"x"}`), &u); err != nil || u.toUser("", nil).ID != 0 {
		t.Fatalf("missing id: %v %d", err, u.toUser("", nil).ID)
	}
}

func TestWireUserPermissions(t *testing.T) {
	for _, tc := range []struct {
		name, response string
		want           []string
	}{
		{"response permissions", `{"user":{"permissions":["a.b"]},"effectivePermissions":["c.d"]}`, []string{"c.d"}},
		{"legacy effective permissions", `{"user":{"permissions":["a.b"],"effectivePermissions":["a.b","c.d"]}}`, []string{"a.b", "c.d"}},
		{"legacy own permissions", `{"user":{"permissions":["a.b"]}}`, []string{"a.b"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				io.WriteString(w, tc.response)
			}))
			t.Cleanup(server.Close)
			user, err := NewClient(server.URL, "").ByUUID(t.Context(), "u")
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(user.Permissions, tc.want) {
				t.Errorf("permissions = %v, want %v", user.Permissions, tc.want)
			}
		})
	}
}
