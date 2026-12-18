package service

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"time"

	servicepb "fesmu/contract/file/service"
	mdm "fesmu/contract/mdm/entity"
	"golang.org/x/net/html"
)

var (
	ErrInvalidDocument = errors.New("некорректный шаблон документа")
	ErrRendererBusy    = errors.New("очередь формирования документов занята")
	fieldName          = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,63}$`)
	optionCode         = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	placeholder        = regexp.MustCompile(`\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}`)
	tags               = strings.Fields("p span div h1 h2 h3 h4 h5 h6 br hr table tr th td thead tbody tfoot b i u strong em ul ol li small sup sub section article header footer main")
	classNames         = regexp.MustCompile(`^[A-Za-z0-9_ -]{1,128}$`)
	selectors          = regexp.MustCompile(`^(@page|[A-Za-z0-9_.* ,\t\n\r-]+)$`)
	property           = regexp.MustCompile(`^(size|margin|padding|border(-width|-color|-style|-collapse)?|font(-size|-weight|-style|-family)?|line-height|text-(align|indent|decoration|transform)|vertical-align|color|background-color|letter-spacing|white-space|display|width|height|min-width|min-height|max-width|max-height|table-layout|overflow-wrap|word-break|page-break-(before|after|inside)|break-(before|after|inside)|float|clear|list-style-type|(margin|padding|border)-(left|right|top|bottom))$`)
	cssValue           = regexp.MustCompile(`^[-A-Za-z0-9_%#., '"\t\n\r]+$`)
	renderSlots        = make(chan struct{}, 2)
)

//go:embed render.py
var renderScript string

func (s *FileService) StudyCertificateValues(profile *mdm.UserFull) (map[string]string, error) {
	return s.wordGen.StudyCertificateValues(profile)
}

func (s *FileService) RenderDocument(ctx context.Context, req *servicepb.RenderDocumentRequest) ([]byte, error) {
	markup, err := s.documentHTML(req)
	if err != nil || req.ValidateOnly {
		return nil, err
	}
	select {
	case renderSlots <- struct{}{}:
		defer func() { <-renderSlots }()
	default:
		return nil, ErrRendererBusy
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "python3", "-I", "-B", "-c", renderScript)
	cmd.Env = []string{"LANG=C.UTF-8", "HOME=/nonexistent", "PATH=/usr/bin:/bin"}
	cmd.Dir = "/"
	cmd.Stdin = strings.NewReader(markup)
	pdf, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	if !bytes.HasPrefix(pdf, []byte("%PDF-")) || len(pdf) > 4<<20 {
		return nil, errors.New("некорректный PDF")
	}
	return pdf, nil
}

type documentOption struct {
	selected bool
	used     bool
}

func registerOptions(options map[string]*documentOption, f *servicepb.RenderField, validateOnly bool) error {
	if len(f.OptionCodes) == 0 && len(f.SelectedCodes) == 0 && !f.Multiple {
		return nil
	}
	if len(f.OptionCodes) == 0 || (!f.Multiple && len(f.SelectedCodes) > 1) {
		return ErrInvalidDocument
	}
	for _, code := range f.OptionCodes {
		key := f.Name + ":" + code
		if !optionCode.MatchString(code) || options[key] != nil {
			return ErrInvalidDocument
		}
		options[key] = &documentOption{}
	}
	for _, code := range f.SelectedCodes {
		option := options[f.Name+":"+code]
		if option == nil || option.selected {
			return ErrInvalidDocument
		}
		option.selected = true
	}
	if !validateOnly && f.Required && len(f.SelectedCodes) == 0 {
		return fmt.Errorf("%w: не выбран вариант поля %s", ErrInvalidDocument, f.Name)
	}
	return nil
}

func renderOption(tokens *html.Tokenizer, option *documentOption, out *strings.Builder) error {
	if option == nil || tokens.Next() != html.TextToken {
		return ErrInvalidDocument
	}
	text := tokens.Token().Data
	if strings.TrimSpace(text) == "" || strings.ContainsAny(text, "{}") || tokens.Next() != html.EndTagToken {
		return ErrInvalidDocument
	}
	if end := tokens.Token(); end.Data != "span" || len(end.Attr) != 0 {
		return ErrInvalidDocument
	}
	option.used = true
	out.WriteString("<span>")
	if option.selected {
		out.WriteString("<u>")
	}
	out.WriteString(html.EscapeString(text))
	if option.selected {
		out.WriteString("</u>")
	}
	out.WriteString("</span>")
	return nil
}

func (s *FileService) documentHTML(req *servicepb.RenderDocumentRequest) (string, error) {
	if strings.TrimSpace(req.Html) == "" || len(req.Html) > 128<<10 || len(req.Css) > 32<<10 || len(req.Fields) > 100 || !validCSS(req.Css) {
		return "", ErrInvalidDocument
	}
	values := make(map[string]string)
	options := make(map[string]*documentOption)
	for _, f := range req.Fields {
		if f == nil || f.Source != "resolved" || !fieldName.MatchString(f.Name) {
			return "", ErrInvalidDocument
		}
		if _, exists := values[f.Name]; exists {
			return "", ErrInvalidDocument
		}
		if err := registerOptions(options, f, req.ValidateOnly); err != nil {
			return "", err
		}
		value := f.Value
		if !req.ValidateOnly && f.Required && len(f.OptionCodes) == 0 && strings.TrimSpace(value) == "" {
			return "", fmt.Errorf("%w: не заполнено поле %s", ErrInvalidDocument, f.Name)
		}
		if len(value) > 32<<10 {
			return "", ErrInvalidDocument
		}
		values[f.Name] = html.EscapeString(value)
	}

	var out strings.Builder
	out.WriteString("<!doctype html><html lang=\"ru\"><head><style>@page{size:A4}" + req.Css + "</style></head><body>")
	tokens := html.NewTokenizer(strings.NewReader(req.Html))
	used := make(map[string]bool)
	var stack []string
	for n := 0; n < 4096 && out.Len() < 512<<10; n++ {
		kind := tokens.Next()
		if kind == html.ErrorToken {
			if tokens.Err() != io.EOF || len(stack) != 0 || len(used) != len(values) {
				return "", ErrInvalidDocument
			}
			for key, option := range options {
				if !option.used {
					return "", fmt.Errorf("%w: отсутствует вариант %s", ErrInvalidDocument, key)
				}
			}
			out.WriteString("</body></html>")
			return out.String(), nil
		}
		tok := tokens.Token()
		if kind == html.TextToken {
			start := 0
			for _, m := range placeholder.FindAllStringSubmatchIndex(tok.Data, -1) {
				prefix := tok.Data[start:m[0]]
				name := tok.Data[m[2]:m[3]]
				value, ok := values[name]
				if !ok || strings.ContainsAny(prefix, "{}") {
					return "", ErrInvalidDocument
				}
				used[name] = true
				out.WriteString(html.EscapeString(prefix))
				out.WriteString(value)
				if out.Len() > 512<<10 {
					return "", ErrInvalidDocument
				}
				start = m[1]
			}
			rest := tok.Data[start:]
			if strings.ContainsAny(rest, "{}") {
				return "", ErrInvalidDocument
			}
			out.WriteString(html.EscapeString(rest))
			continue
		}
		if !slices.Contains(tags, tok.Data) || len(tok.Attr) > 1 {
			return "", ErrInvalidDocument
		}
		if kind == html.StartTagToken && tok.Data == "span" && len(tok.Attr) == 1 && tok.Attr[0].Key == "data-option" {
			key := tok.Attr[0].Val
			if len(stack) >= 32 || renderOption(tokens, options[key], &out) != nil {
				return "", ErrInvalidDocument
			}
			name, _, _ := strings.Cut(key, ":")
			used[name] = true
			n += 2
			continue
		}
		for _, a := range tok.Attr {
			if a.Key != "class" || !classNames.MatchString(a.Val) {
				return "", ErrInvalidDocument
			}
		}
		switch kind {
		case html.EndTagToken:
			if len(stack) == 0 || stack[len(stack)-1] != tok.Data {
				return "", ErrInvalidDocument
			}
			stack = stack[:len(stack)-1]
		case html.StartTagToken, html.SelfClosingTagToken:
			if tok.Data != "br" && tok.Data != "hr" {
				if kind == html.SelfClosingTagToken || len(stack) >= 32 {
					return "", ErrInvalidDocument
				}
				stack = append(stack, tok.Data)
			}
		default:
			return "", ErrInvalidDocument
		}
		out.WriteString(tok.String())
	}
	return "", ErrInvalidDocument
}

func validCSS(css string) bool {
	for css = strings.TrimSpace(css); css != ""; {
		selector, body, ok := strings.Cut(css, "{")
		if !ok || !selectors.MatchString(strings.TrimSpace(selector)) {
			return false
		}
		declarations, rest, ok := strings.Cut(body, "}")
		if !ok {
			return false
		}
		for item := range strings.SplitSeq(declarations, ";") {
			if strings.TrimSpace(item) == "" {
				continue
			}
			key, value, ok := strings.Cut(item, ":")
			if !ok || !property.MatchString(strings.TrimSpace(key)) || !cssValue.MatchString(strings.TrimSpace(value)) {
				return false
			}
		}
		css = strings.TrimSpace(rest)
	}
	return true
}
