package service

import (
	"errors"
	"strings"
	"testing"

	servicepb "fesmu/contract/file/service"
)

func TestDocumentSubstitution(t *testing.T) {
	s := &FileService{}
	req := &servicepb.RenderDocumentRequest{
		Html: `<p class="request">{{ name }} &amp; {{reason}}. {{name}}</p>`,
		Css:  `@page { size: A4; margin: 2cm; } .request { font: 12pt "Liberation Serif", serif; }`,
		Fields: []*servicepb.RenderField{
			{Name: "name", Source: "resolved", Value: "Тест Имя", Required: true},
			{Name: "reason", Source: "resolved", Value: "<img> & {{name}}", Required: true},
		},
	}
	html, err := s.documentHTML(req)
	if err != nil || !strings.Contains(html, "Тест Имя &amp; &lt;img&gt; &amp; {{name}}. Тест Имя") {
		t.Fatalf("unexpected substitution: %q, %v", html, err)
	}
	req.Fields[1].Value = "  "
	if _, err := s.documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
		t.Fatal("empty required value accepted")
	}
	req.ValidateOnly = true
	if _, err := s.RenderDocument(t.Context(), req); err != nil {
		t.Fatal(err)
	}
}

func TestDocumentRejectsUnsafeTemplates(t *testing.T) {
	s := &FileService{}
	for _, tc := range []struct{ html, css, source string }{
		{`<script>{{x}}</script>`, "", "resolved"},
		{`<p onclick="ok">{{x}}</p>`, "", "resolved"},
		{`<p class="{{x}}">class</p>`, "", "resolved"},
		{`<img src="file:///etc/passwd">{{x}}`, "", "resolved"},
		{`<svg>{{x}}</svg>`, "", "resolved"},
		{`<p>{{x}}</p>`, `@import "https://host";`, "resolved"},
		{`{{x}}`, `p {background: url(file:///local)}`, "resolved"},
		{`{{x}}`, `p {color: u\72l(http://host)}`, "resolved"},
		{`{{x}}`, `p {font-family: "</style><script>bad</script>"}`, "resolved"},
		{`{{x}}`, `@font-face {src:local("abc")}`, "resolved"},
		{`{{x}}`, "", "mdm.passport"},
		{`{{x}}`, "", "study.custom"},
		{`{{y}}`, "", "resolved"},
		{`{{x}}{{x | sql}}`, "", "resolved"},
		{`<p>unused</p>`, "", "resolved"},
		{`<p>{{x}}</div>`, "", "resolved"},
	} {
		req := &servicepb.RenderDocumentRequest{Html: tc.html, Css: tc.css, Fields: []*servicepb.RenderField{{Name: "x", Source: tc.source}}, ValidateOnly: true}
		if _, err := s.RenderDocument(t.Context(), req); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("accepted %+v", tc)
		}
	}
}

func TestDocumentRejectsExternalSources(t *testing.T) {
	for _, source := range []string{"form", "mdm.full_name", "study.course", "certificate.scholarship"} {
		req := &servicepb.RenderDocumentRequest{
			Html:   "<div>{{value}}</div>",
			Fields: []*servicepb.RenderField{{Name: "value", Source: source, Value: "example"}},
		}
		if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("accepted source %q", source)
		}
	}
}

func TestDocumentUnderlinesBooleanOptions(t *testing.T) {
	field := &servicepb.RenderField{Name: "status", Source: "resolved", OptionCodes: []string{"true", "false"}}
	req := &servicepb.RenderDocumentRequest{
		Html:   `<p>Стипендию <span data-option="status:true">получает</span> / <span data-option="status:false">не получает</span></p>`,
		Fields: []*servicepb.RenderField{field},
	}
	for _, tc := range []struct {
		selected []string
		want     string
	}{
		{nil, "<span>получает</span> / <span>не получает</span>"},
		{[]string{"true"}, "<span><u>получает</u></span> / <span>не получает</span>"},
		{[]string{"false"}, "<span>получает</span> / <span><u>не получает</u></span>"},
	} {
		field.SelectedCodes = tc.selected
		markup, err := (&FileService{}).documentHTML(req)
		if err != nil || !strings.Contains(markup, tc.want) {
			t.Errorf("%v: got %q, %v", tc.selected, markup, err)
		}
	}
	field.Required = true
	field.SelectedCodes = nil
	field.Value = "не является выбором"
	if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
		t.Error("accepted a required field without a selection")
	}
	req.ValidateOnly = true
	if _, err := (&FileService{}).RenderDocument(t.Context(), req); err != nil {
		t.Error(err)
	}
}

func TestDocumentUnderlinesMultipleOptions(t *testing.T) {
	req := &servicepb.RenderDocumentRequest{
		Html: `<p>{{name}}: {{reasons}}</p><table><tr><td><span data-option="reasons:order-1">Приказ &amp; выписка</span></td><td><span data-option="reasons:copy">Копия</span></td></tr></table><p><span data-option="reasons:other">Другое</span></p><p><span data-option="reasons:order-1">Приказ</span></p>`,
		Fields: []*servicepb.RenderField{
			{Name: "name", Source: "resolved", Value: "<img>{{reasons}} &"},
			{Name: "reasons", Source: "resolved", Required: true, Multiple: true,
				OptionCodes: []string{"order-1", "copy", "other"}, SelectedCodes: []string{"other", "order-1"}, Value: "Приказ, <b>другое</b>"},
		},
	}
	markup, err := (&FileService{}).documentHTML(req)
	if err != nil {
		t.Fatal(err)
	}
	want := `<p>&lt;img&gt;{{reasons}} &amp;: Приказ, &lt;b&gt;другое&lt;/b&gt;</p><table><tr><td><span><u>Приказ &amp; выписка</u></span></td><td><span>Копия</span></td></tr></table><p><span><u>Другое</u></span></p><p><span><u>Приказ</u></span></p>`
	if !strings.Contains(markup, want) {
		t.Errorf("unexpected markup %q", markup)
	}
}

func TestDocumentRejectsInvalidOptions(t *testing.T) {
	const phrase = `<span data-option="x:a">A</span>`
	req := &servicepb.RenderDocumentRequest{Html: phrase, ValidateOnly: true}
	for _, field := range []*servicepb.RenderField{
		{Name: "x", Source: "resolved"},
		{Name: "x", Source: "mdm.group", OptionCodes: []string{"a"}},
		{Name: "x", Source: "resolved", OptionCodes: []string{"a", "a"}},
		{Name: "x", Source: "resolved", OptionCodes: []string{"a", "b"}},
		{Name: "x", Source: "resolved", OptionCodes: []string{"a"}, SelectedCodes: []string{"b"}},
		{Name: "x", Source: "resolved", OptionCodes: []string{"a"}, SelectedCodes: []string{"a", "a"}, Multiple: true},
	} {
		req.Fields = []*servicepb.RenderField{field}
		if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("accepted %+v", field)
		}
	}
	field := &servicepb.RenderField{Name: "x", Source: "resolved", OptionCodes: []string{"a", "b"}, SelectedCodes: []string{"a", "b"}}
	req.Fields = []*servicepb.RenderField{field}
	req.Html = phrase + `<span data-option="x:b">B</span>`
	if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
		t.Error("accepted several selections in a single-choice field")
	}
	field.SelectedCodes = nil
	for _, code := range []string{"", "extra:code", "a.b", strings.Repeat("a", 65)} {
		field.OptionCodes = []string{code}
		req.Html = strings.Replace(phrase, "x:a", "x:"+code, 1)
		if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("accepted code %q", code)
		}
	}
	field.OptionCodes = []string{"a"}
	for _, bad := range []string{
		`<p data-option="x:a">A</p>`, `<span data-option="x:b">B</span>`, `<span data-option="y:a">A</span>`,
		`<span data-option="x:a"></span>`, `<span data-option="x:a">&nbsp;</span>`,
		`<span data-option="x:a">{{x}}</span>`, `<span data-option="x:a"><b>A</b></span>`,
		`<span data-option="x:a" onclick="bad()">A</span>`, `<span data-option="x:a">A</div>`,
		`<span data-option="x:a">` + phrase + `</span>`, `<span data-option="x:a"/>`,
	} {
		req.Html = phrase + bad
		if _, err := (&FileService{}).documentHTML(req); !errors.Is(err, ErrInvalidDocument) {
			t.Errorf("accepted %q", bad)
		}
	}
}
