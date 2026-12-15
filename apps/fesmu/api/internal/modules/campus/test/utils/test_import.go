package utils

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/charmap"
)

const maxImportBytes = 20 << 20
const maxImportedImages = 50
const maxImportedImageBytes = 5 << 20
const maxImportedImagesBytes = 15 << 20

type ImportedOption struct {
	Text      string
	IsCorrect bool
}

type ImportedQuestion struct {
	Prompt       string
	Section      string
	Options      []ImportedOption
	Images       []ImportedImage
	ImageFileIDs []int64
}

type ImportedImage struct {
	FileName string
	Content  []byte
	MIME     string
}

type docxParagraph struct {
	Text      string
	ImageRefs []string
}

var numberedQuestion = regexp.MustCompile(`^\d+(?:\s+|$)(.*)$`)
var questionNumberPrefix = regexp.MustCompile(`(?i)^\s*(?:вопрос\s*)?\d+\s*(?:\)\s*|[-.:–—](?:\s+|$)|\.(\pL))`)
var optionNumberPrefix = regexp.MustCompile(`^\s*\d+\s*[.)]\s+`)

// StripQuestionNumbering removes a leading question label, avoiding duplicate numbering in views and exports.
func StripQuestionNumbering(prompt string) string {
	return strings.TrimSpace(questionNumberPrefix.ReplaceAllString(prompt, "$1"))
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
			} else {
				questions = append(questions, ImportedQuestion{Prompt: questionText, Section: "Раздел 1", Options: append([]ImportedOption(nil), options...)})
			}
		}
		prompt, options = nil, nil
	}

	for _, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		questionText := StripQuestionNumbering(trimmed)
		if questionText == trimmed && (len(prompt) == 0 || len(options) > 0) {
			questionText = numberedQuestion.ReplaceAllString(trimmed, "$1")
		}
		if questionText != trimmed {
			flush()
			if questionText != "" {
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
			if answer == "" {
				warnings = append(warnings, "Пустой вариант ответа пропущен.")
				continue
			}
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
	var relationships *zip.File
	var expandedBytes uint64
	for _, file := range archive.File {
		expandedBytes += file.UncompressedSize64
		if expandedBytes > 80<<20 {
			return nil, nil, fmt.Errorf("%w: DOCX expands beyond the safety limit", ErrInvalidImport)
		}
		if file.Name == "word/document.xml" {
			document = file
		}
		if file.Name == "word/_rels/document.xml.rels" {
			relationships = file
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
	imageTargets, err := readDOCXImageRelationships(relationships)
	if err != nil {
		return nil, nil, err
	}
	imagesByRef := make(map[string]ImportedImage)
	imageCount, totalImageBytes := 0, 0
	for _, paragraph := range paragraphs {
		for _, ref := range paragraph.ImageRefs {
			imageCount++
			if imageCount > maxImportedImages {
				return nil, nil, fmt.Errorf("%w: embedded image count exceeds the limit", ErrInvalidImport)
			}
			if image, ok := imagesByRef[ref]; ok {
				totalImageBytes += len(image.Content)
				if totalImageBytes > maxImportedImagesBytes {
					return nil, nil, fmt.Errorf("%w: embedded image total size exceeds the limit", ErrInvalidImport)
				}
				continue
			}
			target, ok := imageTargets[ref]
			if !ok {
				return nil, nil, fmt.Errorf("%w: image relationship is missing", ErrInvalidImport)
			}
			mediaPath := path.Clean(path.Join("word", target))
			if !strings.HasPrefix(mediaPath, "word/media/") {
				return nil, nil, fmt.Errorf("%w: invalid image path in DOCX", ErrInvalidImport)
			}
			var media *zip.File
			for _, file := range archive.File {
				if path.Clean(file.Name) == mediaPath {
					media = file
					break
				}
			}
			if media == nil || media.UncompressedSize64 == 0 || media.UncompressedSize64 > maxImportedImageBytes {
				return nil, nil, fmt.Errorf("%w: embedded image exceeds the size limit", ErrInvalidImport)
			}
			imageReader, err := media.Open()
			if err != nil {
				return nil, nil, fmt.Errorf("%w: cannot open embedded image", ErrInvalidImport)
			}
			data, readErr := io.ReadAll(io.LimitReader(imageReader, maxImportedImageBytes+1))
			closeErr := imageReader.Close()
			if readErr != nil || closeErr != nil || len(data) == 0 || len(data) > maxImportedImageBytes {
				return nil, nil, fmt.Errorf("%w: cannot safely read embedded image", ErrInvalidImport)
			}
			totalImageBytes += len(data)
			if totalImageBytes > maxImportedImagesBytes {
				return nil, nil, fmt.Errorf("%w: embedded image total size exceeds the limit", ErrInvalidImport)
			}
			imagesByRef[ref] = ImportedImage{FileName: filepath.Base(media.Name), Content: data}
		}
	}

	var warnings []string
	var block []string
	var blockImages []ImportedImage
	var questions []ImportedQuestion
	flush := func() {
		if len(block) == 0 {
			blockImages = nil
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
				if strings.TrimSpace(answer) != "" {
					options = append(options, ImportedOption{Text: strings.TrimSpace(answer), IsCorrect: correct})
				}
			}
		}
		if questionText != "" {
			if len(options) < 2 {
				warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: нужно не меньше двух абзацев с вариантами ответа.", shorten(questionText)))
			} else if !hasCorrectOption(options) {
				warnings = append(warnings, fmt.Sprintf("Вопрос «%s» пропущен: не отмечен правильный ответ (@).", shorten(questionText)))
			} else {
				questions = append(questions, ImportedQuestion{Prompt: questionText, Section: "Раздел 1", Options: options, Images: append([]ImportedImage(nil), blockImages...)})
			}
		}
		block = nil
		blockImages = nil
	}
	for _, paragraph := range paragraphs {
		for _, ref := range paragraph.ImageRefs {
			blockImages = append(blockImages, imagesByRef[ref])
		}
		if strings.TrimSpace(paragraph.Text) == "" && len(paragraph.ImageRefs) == 0 {
			flush()
			continue
		}
		if strings.TrimSpace(paragraph.Text) != "" {
			block = append(block, paragraph.Text)
		}
	}
	flush()
	if len(questions) == 0 {
		return nil, warnings, fmt.Errorf("%w: no valid questions found", ErrInvalidImport)
	}
	return questions, warnings, nil
}

func readDOCXParagraphs(reader io.Reader) ([]docxParagraph, error) {
	decoder := xml.NewDecoder(reader)
	var paragraphs []docxParagraph
	var paragraph strings.Builder
	var imageRefs []string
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
				imageRefs = nil
			case "blip":
				if inParagraph {
					for _, attr := range value.Attr {
						if attr.Name.Local == "embed" && attr.Value != "" {
							imageRefs = append(imageRefs, attr.Value)
						}
					}
				}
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
					paragraphs = append(paragraphs, docxParagraph{Text: paragraph.String(), ImageRefs: append([]string(nil), imageRefs...)})
				}
				inParagraph = false
			}
		}
	}
}

func readDOCXImageRelationships(file *zip.File) (map[string]string, error) {
	result := make(map[string]string)
	if file == nil {
		return result, nil
	}
	reader, err := file.Open()
	if err != nil {
		return nil, fmt.Errorf("%w: cannot read DOCX image relationships", ErrInvalidImport)
	}
	defer reader.Close()
	decoder := xml.NewDecoder(io.LimitReader(reader, 1<<20))
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return result, nil
		}
		if err != nil {
			return nil, fmt.Errorf("%w: invalid DOCX image relationships", ErrInvalidImport)
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "Relationship" {
			continue
		}
		id, target, external := "", "", false
		for _, attr := range start.Attr {
			switch attr.Name.Local {
			case "Id":
				id = attr.Value
			case "Target":
				target = attr.Value
			case "TargetMode":
				external = strings.EqualFold(attr.Value, "External")
			}
		}
		if strings.HasPrefix(id, "rId") && target != "" && !external {
			result[id] = target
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
		return isCorrect, line, true
	}
	if isCorrect {
		line = stripOptionNumbering(line)
		return true, line, true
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
