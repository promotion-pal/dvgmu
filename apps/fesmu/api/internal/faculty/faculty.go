// Package faculty — факультет студента (по зачётке), курс (по группе) и
// деканат сотрудника (по подразделению в MDM). Общие правила для справок и
// раздела «Деканат».
package faculty

import (
	"strconv"
	"strings"

	mdmenum "fesmu/contract/mdm/enum"
)

// Первые две цифры зачётки (FFYYNNN) обозначают программу обучения.
// Несколько программ могут относиться к одному факультету.
const (
	Unknown    int32 = 0
	Medical    int32 = 10 // лечебный
	Pediatric  int32 = 20 // педиатрический
	Dental     int32 = 30 // стоматологический
	Pharmacy   int32 = 40 // фармации и биомедицины
	College    int32 = 60 // медико-фармацевтический колледж
	Humanities int32 = 71 // медико-гуманитарный
)

var facultyLabels = map[int32]string{
	Medical:    "Лечебный факультет",
	Pediatric:  "Педиатрический факультет",
	Dental:     "Стоматологический факультет",
	Pharmacy:   "Факультет фармации и биомедицины",
	College:    "Медико-фармацевтический колледж",
	Humanities: "Медико-гуманитарный факультет",
}

func OfProgram(code int32) int32 {
	switch code {
	case 11:
		return Pharmacy
	case 55, 56, 57:
		return Humanities
	case 62, 64:
		return College
	}
	if _, ok := facultyLabels[code]; ok {
		return code
	}
	return Unknown
}

func FromRecordBook(recordBook string) int32 {
	return OfProgram(ProgramFromRecordBook(recordBook))
}

func ProgramFromRecordBook(recordBook string) int32 {
	rb := strings.TrimSpace(recordBook)
	if len(rb) != 7 || strings.Trim(rb, "0123456789") != "" {
		return Unknown
	}
	code, err := strconv.Atoi(rb[:2])
	if err != nil {
		return Unknown
	}
	if OfProgram(int32(code)) == Unknown {
		return Unknown
	}
	return int32(code)
}

// All — коды факультетов по порядку (для списков и подписей).
var All = []int32{Medical, Pediatric, Dental, Pharmacy, College, Humanities}

// Label — название для журнала и кабинета; "" — не определён.
func Label(code int32) string { return facultyLabels[OfProgram(code)] }

// deaneries — деканат (подразделение сотрудника в MDM) → его факультет.
var deaneries = map[mdmenum.UserEmployeeDepartment]int32{
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_MEDIKO_FARMATSEVTICHESKII_KOLLEDZH:         College,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_MEDIKO_FARMATSEVTICHESKIY_KOLLEDZH:         College,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA:               Medical,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_PEDIATRICHESKOGO_FAKULTETA:         Pediatric,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_STOMATOLOGICHESKOGO_FAKULTETA:      Dental,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_FAKULTETA_FARMATSII_I_BIOMEDITSINY: Pharmacy,
	mdmenum.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_DEKANAT_MEDIKO_GUMANITARNOGO_FAKULTETA:     Humanities,
}

// OfDepartments — факультеты деканатов, в которых работает сотрудник.
func OfDepartments(departments []mdmenum.UserEmployeeDepartment) map[int32]bool {
	out := map[int32]bool{}
	for _, d := range departments {
		if f, ok := deaneries[d]; ok {
			out[f] = true
		}
	}
	return out
}

// Course — третья цифра пятизначного номера (10601 → 6), первая у коротких групп (309 → 3).
func Course(group string) int32 {
	g := strings.TrimSpace(group)
	if len(g) == 5 && strings.Trim(g, "0123456789") == "" {
		if g[2] < '1' || g[2] > '6' {
			return 0
		}
		return int32(g[2] - '0')
	}
	if g == "" || g[0] < '1' || g[0] > '6' {
		return 0
	}
	return int32(g[0] - '0')
}
