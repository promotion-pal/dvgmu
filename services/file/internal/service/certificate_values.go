package service

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	mdmentity "fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
)

var (
	ErrInvalidRecordBook  = errors.New("некорректный номер зачётной книжки")
	ErrUnknownFacultyCode = errors.New("неизвестный код факультета")
)

func (s *Service) StudyCertificateValues(profile *mdmentity.UserFull) (map[string]string, error) {
	if profile.GetUser() == nil || profile.GetStudent() == nil {
		return nil, errors.New("пользователь не имеет профиля студента в MDM")
	}
	user, student := profile.GetUser(), profile.GetStudent()
	_, facultyAdj, dean, _ := facultyInfo(student.GetRecordBook())

	admissionYear, course, err := courseFromRecordBook(student.GetRecordBook())
	courseStr := ""
	if student.GetAdmissionYear() > 0 {
		admissionYear = int(student.GetAdmissionYear())
	}
	if student.GetCourse() > 0 {
		courseStr = strconv.Itoa(int(student.GetCourse()))
	} else if groupCourse := courseFromGroup(student.GetGroup()); groupCourse != 0 {
		courseStr = strconv.Itoa(groupCourse)
	} else if err == nil {
		courseStr = strconv.Itoa(course)
	}

	specialty, years, err := specialtyInfo(student.GetRecordBook())

	if name := strings.TrimSpace(student.GetDean()); name != "" {
		dean = name
	}

	startDate, endDate, normativeTerm := "", "", ""
	if admissionYear > 0 && years > 0 {
		startDate = fmt.Sprintf("01.09.%d", admissionYear)
		endDate = fmt.Sprintf("30.06.%d", admissionYear+years)
		normativeTerm = fmt.Sprintf("%d %s", years, yearsWord(int32(years)))
	}

	form, accusative := "очной", "очную"
	if err == nil {
		switch strings.TrimSpace(student.GetRecordBook())[:2] {
		case "57":
			form, accusative = "заочной", "заочную"
		case "71":
			form, accusative = "очно-заочной", "очно-заочную"
		}
	}
	fundingSource := fundingSourceLabel(student.GetEducationForm())

	return map[string]string{
		"last_name": user.GetLastName(), "first_name": user.GetFirstName(), "patronymic": user.GetPatronymic(),
		"attendanceForm":           form,
		"attendanceFormAccusative": accusative,
		"birthday":                 formatBirthday(user),
		"course":                   courseStr,
		"specialty":                specialty,
		"startDate":                startDate,
		"endDate":                  endDate,
		"normativeTerm":            normativeTerm,
		"fundingSource":            fundingSource,
		"signature":                certificateSignature(facultyAdj),
		"dean":                     dean,
	}, nil
}

func formatBirthday(user *mdmentity.User) string {
	if user.GetBirthday() == nil {
		return ""
	}
	return user.GetBirthday().AsTime().Format("02.01.2006")
}

func certificateSignature(adjective string) string {
	switch adjective {
	case "":
		return ""
	case "Медико-фармацевтического колледжа":
		return "Медико-фармацевтический колледж"
	case "Фармации и биомедицины", "Фармацевтического ф.":
		return "Декан факультета фармации и биомедицины"
	case "МГФ":
		return "Декан медико-гуманитарного факультета"
	default:
		return "Декан " + strings.ToLower(strings.TrimSuffix(adjective, " ф.")) + " факультета"
	}
}

func facultyInfo(recordBook string) (faculty, adjective, dean string, err error) {
	digits := strings.TrimSpace(recordBook)
	if len(digits) != 7 {
		return "", "", "", fmt.Errorf("%w: expected 7 digits, got %d", ErrInvalidRecordBook, len(digits))
	}
	code, convErr := strconv.Atoi(digits)
	if convErr != nil {
		return "", "", "", fmt.Errorf("%w: not a number", ErrInvalidRecordBook)
	}

	switch code / 100000 {
	case 10:
		return "Лечебный ф.", "Лечебного", "Власюк И. В.", nil
	case 20:
		return "Педиатрический ф.", "Педиатрического ф.", "Каплиева О. В.", nil
	case 30:
		return "Стоматологический ф.", "Стоматологического ф.", "Юркевич А. В.", nil
	case 11:
		return "Факультет фармации и биомедицины", "Фармации и биомедицины", "Слободенюк Е. В.", nil
	case 40:
		return "Фармацевтический ф.", "Фармацевтического ф.", "Слободенюк Е. В.", nil
	case 60, 62, 64:
		return "Медико-фармацевтический колледж", "Медико-фармацевтического колледжа", "", nil
	case 55, 56, 57, 71:
		return "МГФ", "МГФ", "Витько Е. В.", nil
	default:
		return "", "", "", fmt.Errorf("%w: %d", ErrUnknownFacultyCode, code/100000)
	}
}

// Match MDM for profiles created before Student.course was added.
func courseFromGroup(value string) int {
	group := strings.TrimSpace(value)
	if len(group) == 5 && strings.Trim(group, "0123456789") == "" {
		group = group[2:]
	}
	if group != "" && group[0] >= '1' && group[0] <= '6' {
		return int(group[0] - '0')
	}
	return 0
}

func courseFromRecordBook(recordBook string) (admissionYear, course int, err error) {
	digits := strings.TrimSpace(recordBook)
	if len(digits) != 7 {
		return 0, 0, fmt.Errorf("%w: expected 7 digits, got %d", ErrInvalidRecordBook, len(digits))
	}
	code, convErr := strconv.Atoi(digits)
	if convErr != nil {
		return 0, 0, fmt.Errorf("%w: not a number", ErrInvalidRecordBook)
	}

	yearCode := (code % 100000) / 1000
	admissionYear = 2000 + yearCode

	course = time.Now().Year() - admissionYear + 1
	if course < 1 {
		course = 1
	}
	if course > 6 {
		course = 6
	}
	return admissionYear, course, nil
}

// Program names match the Campus catalog. A zero term leaves unconfirmed study dates blank.
func specialtyInfo(recordBook string) (specialty string, years int, err error) {
	digits := strings.TrimSpace(recordBook)
	if len(digits) != 7 {
		return "", 0, fmt.Errorf("%w: expected 7 digits, got %d", ErrInvalidRecordBook, len(digits))
	}
	code, convErr := strconv.Atoi(digits)
	if convErr != nil {
		return "", 0, fmt.Errorf("%w: not a number", ErrInvalidRecordBook)
	}

	switch code / 100000 {
	case 10:
		return "31.05.01 Лечебное дело", 6, nil
	case 20:
		return "31.05.02 Педиатрия", 6, nil
	case 30:
		return "31.05.03 Стоматология", 5, nil
	case 40:
		return "33.05.01 Фармация", 5, nil
	case 11:
		return "30.05.01 Медицинская биохимия", 0, nil
	case 55:
		return "37.05.01 Клиническая психология", 0, nil
	case 56, 57:
		return "39.03.02 Социальная работа", 0, nil
	case 60:
		return "33.02.01 Фармация", 0, nil
	case 62:
		return "31.02.06 Стоматология профилактическая", 0, nil
	case 64:
		return "31.02.05 Стоматология ортопедическая", 0, nil
	case 71:
		return "34.03.02 Сестринское дело", 0, nil
	default:
		return "", 0, fmt.Errorf("%w: %d", ErrUnknownFacultyCode, code/100000)
	}
}

// fundingSourceLabel is the genitive phrase for "... за счёт средств {}."
// (StudyCertificate), keyed off the same enum as educationFormLabel.
func fundingSourceLabel(f mdmenum.UserStudentEducationForm) string {
	switch f {
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET:
		return "федерального бюджета"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET:
		return "целевого обучения"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT:
		return "договора об оказании платных образовательных услуг"
	case mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA:
		return "специальной квоты"
	default:
		return ""
	}
}
