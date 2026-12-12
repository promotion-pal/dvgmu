package manualimport

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

type RoomRow struct {
	Source       string
	Site         string
	Address      string
	Number       string
	Name         string
	Department   string
	Kind         string
	CapacityText string
	Capacity     *int32
	Clinical     bool
}

type screenSheet int

const (
	departmentScreen screenSheet = iota + 1
	lectureScreen
	clinicalScreen
	computerScreen
)

var (
	corpusLabel       = regexp.MustCompile(`(?i)^(?:корпус\s*№?\s*([0-9]+)|([0-9]+)\s+корпус)(?:\s*\([^()]+\))?$`)
	roomNumber        = regexp.MustCompile(`^([0-9]+(?:[./-][0-9]+)?[\pL]?)(?:\s*(\(.+\)))?$`)
	labeledRoomNumber = regexp.MustCompile(`(?i)(?:^|[\s,])(?:ауд(?:итория)?|каб(?:инет)?|офис)\.?\s*№?\s*([0-9]+(?:[./-][0-9]+)?[\pL]?)`)
	capacityValue     = regexp.MustCompile(`(?i)^\(?\s*([0-9]+)\s*(?:чел\.?|мест(?:а)?)?\s*\)?$`)
	capacityRange     = regexp.MustCompile(`(?i)^\(?\s*[0-9]+\s*(?:чел\.?)?\s*(?:[-–—/]|и)\s*[0-9]+\s*(?:чел\.?|мест(?:а)?)?\s*\)?$`)
	embeddedCapacity  = regexp.MustCompile(`(?i)\(\s*[0-9]+(?:\s*[-–—/]\s*[0-9]+)?\s*(?:чел\.?|мест(?:а)?)\s*\)`)
	addressLine       = regexp.MustCompile(`(?i)(?:^|[\s,])(?:ул(?:ица)?\.?|бульвар|пер(?:еулок)?\.?|шоссе|проспект)(?:\s|\.)*[^,\n]+`)
)

func ParseRoomScreen(data []byte) ([]RoomRow, error) {
	w, err := openWorkbook(data)
	if err != nil {
		return nil, err
	}
	sheets := make([]*sheetData, len(w.sheets))
	kinds := make([]screenSheet, len(w.sheets))
	seen := make(map[screenSheet]int)
	for i, link := range w.sheets {
		kind, headerRows := screenKind(link.Name)
		if kind == 0 {
			return nil, fmt.Errorf("неизвестный лист экрана аудиторий «%s»", link.Name)
		}
		s, err := w.loadSheet(link, headerRows, maxSheetCols, headerRows)
		if err != nil {
			return nil, err
		}
		if err := w.validateScreenHeadings(s, kind); err != nil {
			return nil, err
		}
		sheets[i], kinds[i] = s, kind
		seen[kind]++
	}
	if seen[departmentScreen] == 0 || seen[clinicalScreen] != 1 || seen[lectureScreen] != 1 || seen[computerScreen] != 1 {
		return nil, fmt.Errorf("ожидается «ЭКРАН» с листами корпусов, лекционных залов, клинических баз и компьютерных классов")
	}

	var result []RoomRow
	addresses := make(map[string]string)
	for i, s := range sheets {
		if kinds[i] != lectureScreen {
			continue
		}
		rows, err := w.readRoomSheet(s, lectureScreen)
		if err != nil {
			return nil, err
		}
		for _, room := range rows {
			if room.Site != "" && room.Address != "" {
				if current := addresses[room.Site]; current != "" && current != room.Address {
					return nil, fmt.Errorf("%s: у корпуса разные адреса", room.Source)
				}
				addresses[room.Site] = room.Address
			}
		}
		result = append(result, rows...)
	}
	for i, s := range sheets {
		if kinds[i] == lectureScreen {
			continue
		}
		rows, err := w.readRoomSheet(s, kinds[i])
		if err != nil {
			return nil, err
		}
		for _, room := range rows {
			if room.Address == "" {
				room.Address = addresses[room.Site]
			}
			result = append(result, room)
		}
	}
	return result, nil
}

func screenKind(name string) (screenSheet, int) {
	switch {
	case corpusLabel.MatchString(name):
		return departmentScreen, 4
	case strings.EqualFold(name, "Клинические базы"):
		return clinicalScreen, 3
	case strings.EqualFold(name, "Комп. классы"):
		return computerScreen, 5
	case strings.EqualFold(name, "Лекц. залы и межкаф. ауд."):
		return lectureScreen, 3
	default:
		return 0, 0
	}
}

func (w *workbook) validateScreenHeadings(s *sheetData, kind screenSheet) error {
	switch kind {
	case departmentScreen:
		return w.screenHeadings(s, map[int]string{1: "Название кафедры", 4: "Вместимость"}, 3)
	case clinicalScreen:
		return w.screenHeadings(s, map[int]string{1: "Клиническая база", 2: "Кафедра", 3: "Отделение/корпус/№ аудитории"}, 0)
	case computerScreen:
		if err := w.requireHeading(s, 1, 3, "Компьютерные классы"); err != nil {
			return err
		}
		return w.screenHeadings(s, map[int]string{5: "Вместимость"}, 4)
	case lectureScreen:
		title, err := w.value(s, 1, 3, false)
		if err != nil || !strings.HasPrefix(strings.ToUpper(title), "ЭКРАН ЭКСПЛУАТАЦИИ ЛЕКЦИОННЫХ ЗАЛОВ И АУДИТОРИЙ ") {
			return fmt.Errorf("%s: ожидался заголовок экрана лекционных залов и аудиторий", s.source(1, 3))
		}
		if err := w.requireHeading(s, 3, 2, "Время"); err != nil {
			return err
		}
		return w.requireHeading(s, 3, 1, "День недели")
	default:
		return fmt.Errorf("неизвестный лист экрана аудиторий «%s»", s.name)
	}
}

func (w *workbook) screenHeadings(s *sheetData, headings map[int]string, numberRow int) error {
	for row := 1; row <= 5; row++ {
		if heading := headings[row]; heading != "" {
			if err := w.requireHeading(s, row, 1, heading); err != nil {
				return err
			}
		}
	}
	if numberRow != 0 {
		return w.requireHeading(s, numberRow, 1, "№ ауд.", "№ аудитории")
	}
	return nil
}

func (w *workbook) mergedValue(s *sheetData, row, col int, numeric bool) (string, error) {
	a := s.anchor(row, col)
	value, err := w.value(s, a.row, a.col, numeric)
	if err != nil || a == (cellPos{row, col}) {
		return value, err
	}
	own, err := w.value(s, row, col, numeric)
	if err != nil || own != "" {
		return "", fmt.Errorf("%s: значение скрыто объединением ячеек", s.source(row, col))
	}
	return value, nil
}

func (w *workbook) readRoomSheet(s *sheetData, kind screenSheet) ([]RoomRow, error) {
	siteRow, departmentRow, numberRow, capacityRow := 0, 0, 3, 0
	switch kind {
	case departmentScreen:
		departmentRow, capacityRow = 1, 4
	case lectureScreen:
		siteRow = 2
	case clinicalScreen:
		siteRow, departmentRow = 1, 2
	case computerScreen:
		siteRow, numberRow, capacityRow = 3, 4, 5
	}

	var result []RoomRow
	lastColumn := 2
	for pos, raw := range s.cells {
		if pos.row <= max(siteRow, departmentRow, numberRow, capacityRow) &&
			(raw.Value != "" || raw.Inline.text() != "" || raw.Formula != nil) {
			lastColumn = max(lastColumn, pos.col)
		}
	}
	for col := 3; col <= lastColumn; col++ {
		row := RoomRow{Source: s.source(numberRow, col), Clinical: kind == clinicalScreen}
		rawRoom, err := w.mergedValue(s, numberRow, col, true)
		if err != nil {
			return nil, err
		}
		site := s.name
		if siteRow != 0 {
			site, err = w.mergedValue(s, siteRow, col, false)
		}
		if err != nil {
			return nil, err
		}
		row.Site, row.Address = roomSite(site)
		if departmentRow != 0 {
			department, err := w.mergedValue(s, departmentRow, col, false)
			if err != nil {
				return nil, err
			}
			if department != "" {
				if !strings.HasPrefix(strings.ToLower(department), "кафедра ") {
					return nil, fmt.Errorf("%s: ожидается название кафедры", s.source(departmentRow, col))
				}
				name, location, _ := strings.Cut(department, "\n")
				row.Department = strings.TrimSpace(name)
				if location != "" {
					row.Site, row.Address = roomSite(strings.Trim(strings.TrimSpace(location), "()"))
				}
			}
		}
		if capacityRow != 0 {
			row.CapacityText, err = w.mergedValue(s, capacityRow, col, true)
			if err != nil {
				return nil, err
			}
		} else if kind == lectureScreen {
			row.CapacityText = embeddedCapacity.FindString(rawRoom)
			rawRoom = strings.TrimSpace(embeddedCapacity.ReplaceAllString(rawRoom, ""))
		} else if capacityValue.MatchString(rawRoom) && strings.HasPrefix(rawRoom, "(") {
			row.CapacityText, rawRoom = rawRoom, ""
		}
		if row.CapacityText != "" {
			row.Capacity, err = parseRoomCapacity(row.CapacityText)
			if err != nil {
				location := row.Source
				if capacityRow != 0 {
					location = s.source(capacityRow, col)
				}
				return nil, fmt.Errorf("%s: %w", location, err)
			}
		}
		if rawRoom != "" {
			populateRoomName(&row, rawRoom, kind)
		}
		switch kind {
		case departmentScreen:
			if rawRoom == "" && row.CapacityText != "" {
				return nil, fmt.Errorf("%s: указана вместимость без аудитории", row.Source)
			}
			if rawRoom != "" && row.Department == "" {
				return nil, fmt.Errorf("%s: не указана кафедра аудитории", row.Source)
			}
		case computerScreen:
			row.Kind = "computer"
			if rawRoom != "" && row.Site == "" {
				return nil, fmt.Errorf("%s: не указан корпус компьютерного класса", row.Source)
			}
		}
		if rawRoom != "" || row.Clinical && row.Site != "" {
			result = append(result, row)
		}
	}
	if len(result) == 0 {
		return nil, fmt.Errorf("на листе «%s» нет аудиторий", s.name)
	}
	return result, nil
}

func parseRoomCapacity(value string) (*int32, error) {
	proposed := capacityValue.FindStringSubmatch(value)
	if proposed != nil {
		n, err := strconv.ParseInt(proposed[1], 10, 32)
		if err == nil && n > 0 {
			capacity := int32(n)
			return &capacity, nil
		}
	}
	if capacityRange.MatchString(value) || value == "-" || value == "—" {
		return nil, nil
	}
	return nil, fmt.Errorf("ожидается положительная вместимость")
}

func roomSite(raw string) (string, string) {
	name, address := raw, ""
	lines := strings.Split(raw, "\n")
	for i, line := range lines {
		index := addressLine.FindStringIndex(strings.TrimSpace(line))
		if index == nil {
			continue
		}
		if i == 0 && strings.Contains(line, ",") && index[0] > 0 {
			name = strings.Trim(strings.TrimSpace(line)[:index[0]], ", \t\r\n")
			address = strings.Join(strings.Fields(strings.Trim(strings.TrimSpace(line)[index[0]:], ", ")), " ")
		} else if i > 0 || index[0] == 0 {
			name = strings.Join(lines[:i], " ")
			address = strings.Join(strings.Fields(strings.Join(lines[i:], " ")), " ")
		}
		if address != "" {
			break
		}
	}
	name = strings.Join(strings.Fields(name), " ")
	if corpus := corpusLabel.FindStringSubmatch(name); corpus != nil {
		name = "Корпус №" + corpus[1] + corpus[2]
	}
	return name, address
}

func populateRoomName(row *RoomRow, raw string, kind screenSheet) {
	clean := strings.Join(strings.Fields(raw), " ")
	if kind == lectureScreen {
		row.Kind = "shared"
		if strings.HasPrefix(strings.ToLower(clean), "зал ") {
			row.Kind = "lecture"
		}
	}
	if match := roomNumber.FindStringSubmatch(clean); match != nil {
		row.Number, row.Name = match[1], "Аудитория "+match[1]
		if match[2] != "" {
			row.Name += " " + match[2]
		}
		return
	}
	row.Name = clean
	if match := labeledRoomNumber.FindStringSubmatch(clean); match != nil {
		row.Number = match[1]
	}
	if kind == clinicalScreen {
		name, address := roomSite(raw)
		if address != "" {
			row.Address = address
			if name == "" {
				row.Name = ""
			}
		}
	}
}
