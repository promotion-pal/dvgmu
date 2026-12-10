package utils

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/charmap"
)

const maxImportBytes = 20 << 20
const maxImportedQuestions = 500

type ImportedOption struct {
	Text      string
	IsCorrect bool
}

type ImportedQuestion struct {
	Prompt  string
	Options []ImportedOption
}

var numberedQuestion = regexp.MustCompile(`^\s*\d+\s*[.)]?\s*(.*)$`)
var questionNumberPrefix = regexp.MustCompile(`(?i)^\s*(?:вопрос\s*)?\d+\s*[-.):–—]\s*`)
var optionNumberPrefix = regexp.MustCompile(`^\s*\d+\s*[.)]\s+`)

// StripQuestionNumbering removes a leading question label, avoiding duplicate numbering in views and exports.
func StripQuestionNumbering(prompt string) string {
	return strings.TrimSpace(questionNumberPrefix.ReplaceAllString(prompt, ""))
}

func stripOptionNumbering(answer string) string {
	return strings.TrimSpace(optionNumberPrefix.ReplaceAllString(answer, ""))
}

// ParseTestDocument parses a plain-text or DOCX test file into an unsaved draft.
func ParseTestDocument(filename string, content []byte) ([]ImportedQuestion, []string, error) {
	if len(content) == 0 {
		return nil, nil, fmt.Errorf("%w: empty file", ErrInvalidImport)
	}
	if len(content) > maxImportBytes {
		return nil, nil, ErrImportTooLarge
	}
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".txt":
		return parseTXT(content)
	case ".docx":
		return parseDOCX(content)
	default:
		return nil, nil, fmt.Errorf("%w: supported formats are .txt and .docx", ErrInvalidImport)
	}
}

func parseTXT(content []byte) ([]ImportedQuestion, []string, error) {
	text := string(content)
	if !utf8.Valid(content) {
		decoded, err := charmap.Windows1251.NewDecoder().Bytes(content)
		if err != nil {
			return nil, nil, fmt.Errorf("%w: could not decode text", ErrInvalidImport)
		}
		text = string(decoded)
	}
	var warnings []string
	var questions []ImportedQuestion
	truncated := false
	var prompt []string
	var options []ImportedOption
	flush := func() {
		questionText := strings.TrimSpace(strings.Join(prompt, "\n"))
		if questionText == "" {
			prompt, options = nil, nil
			return
		}
		if len(options) < 2 {
			warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: нужно не меньше двух вариантов ответа.", shorten(questionText)))
		} else {
			correct := false
			for _, option := range options {
				correct = correct || option.IsCorrect
			}
			if !correct {
				warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: не отмечен правильный ответ (@).", shorten(questionText)))
			} else if len(questions) < maxImportedQuestions {
				questions = append(questions, ImportedQuestion{Prompt: questionText, Options: append([]ImportedOption(nil), options...)})
			} else {
				truncated = true
			}
		}
		prompt, options = nil, nil
	}

	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if match := numberedQuestion.FindStringSubmatch(trimmed); match != nil {
			flush()
			if questionText := strings.TrimSpace(match[1]); questionText != "" {
				prompt = append(prompt, questionText)
			}
			continue
		}
		if trimmed == "" {
			if len(options) > 0 {
				flush()
			} else if len(prompt) > 0 {
				prompt = append(prompt, "")
			}
			continue
		}

		isCorrect, answer, isOption := parseAnswerLine(trimmed)
		if isOption {
			options = append(options, ImportedOption{Text: answer, IsCorrect: isCorrect})
			continue
		}
		if len(options) > 0 {
			options[len(options)-1].Text += "\n" + trimmed
		} else if len(prompt) > 0 {
			prompt = append(prompt, trimmed)
		} else {
			warnings = append(warnings, fmt.Sprintf("Строка не привязана к вопросу и пропущена: «%s».", shorten(trimmed)))
		}
	}
	flush()
	if truncated {
		warnings = append(warnings, "Импорт ограничен первыми 500 вопросами.")
	}
	if len(questions) == 0 {
		return nil, warnings, fmt.Errorf("%w: no valid questions found", ErrInvalidImport)
	}
	return questions, warnings, nil
}

func parseDOCX(content []byte) ([]ImportedQuestion, []string, error) {
	archive, err := zip.NewReader(bytes.NewReader(content), int64(len(content)))
	if err != nil {
		return nil, nil, fmt.Errorf("%w: invalid DOCX archive", ErrInvalidImport)
	}
	var document *zip.File
	hasImages := false
	for _, file := range archive.File {
		if file.Name == "word/document.xml" {
			document = file
		}
		if strings.HasPrefix(file.Name, "word/media/") {
			hasImages = true
		}
	}
	if document == nil || document.UncompressedSize64 > maxImportBytes {
		return nil, nil, fmt.Errorf("%w: DOCX document content is missing or too large", ErrInvalidImport)
	}
	reader, err := document.Open()
	if err != nil {
		return nil, nil, fmt.Errorf("%w: cannot read DOCX document", ErrInvalidImport)
	}
	paragraphs, readErr := readDOCXParagraphs(reader)
	closeErr := reader.Close()
	if readErr != nil {
		return nil, nil, fmt.Errorf("%w: malformed DOCX document", ErrInvalidImport)
	}
	if closeErr != nil {
		return nil, nil, fmt.Errorf("%w: cannot finish reading DOCX document", ErrInvalidImport)
	}

	var warnings []string
	if hasImages {
		warnings = append(warnings, "Изображения в документе не импортированы; проверьте вопросы с иллюстрациями вручную.")
	}
	var block []string
	var questions []ImportedQuestion
	truncated := false
	flush := func() {
		if len(block) == 0 {
			return
		}
		questionText := StripQuestionNumbering(block[0])
		options := make([]ImportedOption, 0, len(block)-1)
		for _, paragraph := range block[1:] {
			if text := strings.TrimSpace(paragraph); text != "" {
				correct, answer, isOption := parseAnswerLine(text)
				if !isOption {
				answer = stripOptionNumbering(text)
				}
				options = append(options, ImportedOption{Text: answer, IsCorrect: correct})
			}
		}
		if questionText != "" {
			if len(options) < 2 {
				warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: нужно не меньше двух абзацев с вариантами ответа.", shorten(questionText)))
			} else if !hasCorrectOption(options) {
				warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: не отмечен правильный ответ (@).", shorten(questionText)))
			} else if len(questions) < maxImportedQuestions {
				questions = append(questions, ImportedQuestion{Prompt: questionText, Options: options})
			} else {
				truncated = true
			}
		}
		block = nil
	}
	for _, paragraph := range paragraphs {
		if strings.TrimSpace(paragraph) == "" {
			flush()
			continue
		}
		block = append(block, paragraph)
	}
	flush()
	if truncated {
		warnings = append(warnings, "Импорт ограничен первыми 500 вопросами.")
	}
	if len(questions) == 0 {
		return nil, warnings, fmt.Errorf("%w: no valid questions found", ErrInvalidImport)
	}
	return questions, warnings, nil
}

func readDOCXParagraphs(reader io.Reader) ([]string, error) {
	decoder := xml.NewDecoder(reader)
	var paragraphs []string
	var paragraph strings.Builder
	inParagraph := false
	inText := false
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return paragraphs, nil
		}
		if err != nil {
			return nil, err
		}
		switch value := token.(type) {
		case xml.StartElement:
			switch value.Name.Local {
			case "p":
				inParagraph = true
				paragraph.Reset()
			case "t":
				inText = inParagraph
			}
		case xml.CharData:
			if inText {
				paragraph.Write([]byte(value))
			}
		case xml.EndElement:
			switch value.Name.Local {
			case "t":
				inText = false
			case "p":
				if inParagraph {
					paragraphs = append(paragraphs, paragraph.String())
				}
				inParagraph = false
			}
		}
	}
}

func parseAnswerLine(line string) (bool, string, bool) {
	line = strings.TrimSpace(line)
	isCorrect := false
	if strings.HasPrefix(line, "@") {
		isCorrect = true
		line = strings.TrimSpace(strings.TrimPrefix(line, "@"))
	}
	if strings.HasPrefix(line, "#") {
		line = strings.TrimSpace(strings.TrimPrefix(line, "#"))
		if strings.HasPrefix(line, "@") {
			isCorrect = true
			line = strings.TrimSpace(strings.TrimPrefix(line, "@"))
		}
		line = stripOptionNumbering(line)
		return isCorrect, line, line != ""
	}
	if isCorrect {
		line = stripOptionNumbering(line)
		return true, line, line != ""
	}
	return false, line, false
}

func shorten(value string) string {
	value = strings.TrimSpace(value)
	if len([]rune(value)) > 80 {
		return string([]rune(value)[:77]) + "…"
	}
	return value
}

func hasCorrectOption(options []ImportedOption) bool {
	for _, option := range options {
		if option.IsCorrect {
			return true
		}
	}
	return false
}
