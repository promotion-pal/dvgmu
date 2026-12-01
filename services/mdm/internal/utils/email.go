package utils

import (
	"fmt"
	"strings"
)

const emailDomain = "@fesmu.ru"

var transliteration = map[rune]string{
	'а': "a", 'б': "b", 'в': "v", 'г': "g", 'д': "d", 'е': "e", 'ё': "e", 'ж': "zh", 'з': "z", 'и': "i", 'й': "y", 'к': "k", 'л': "l", 'м': "m", 'н': "n", 'о': "o", 'п': "p", 'р': "r", 'с': "s", 'т': "t", 'у': "u", 'ф': "f", 'х': "kh", 'ц': "ts", 'ч': "ch", 'ш': "sh", 'щ': "shch", 'ъ': "", 'ы': "y", 'ь': "", 'э': "e", 'ю': "yu", 'я': "ya",
}

func slug(value string) string {
	var out strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(value)) {
		if mapped, ok := transliteration[r]; ok {
			out.WriteString(mapped)
		} else if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			out.WriteRune(r)
		}
	}
	return out.String()
}

func GenerateEmail(lastName, firstName, patronymic string, taken func(string) (bool, error)) (string, error) {
	last, first, patronymic := slug(lastName), slug(firstName), slug(patronymic)
	if last == "" || first == "" {
		return "", fmt.Errorf("cannot create email without transliterated surname and name")
	}
	candidates := []string{}
	add := func(value string) {
		for _, current := range candidates {
			if current == value {
				return
			}
		}
		candidates = append(candidates, value)
	}
	if patronymic == "" {
		add(last + "_" + first[:1])
		add(last + "_" + first)
	} else {
		add(last + "_" + first[:1] + patronymic[:1])
		add(last + "_" + first + patronymic[:1])
		add(last + "_" + first[:1] + patronymic)
		add(last + "_" + first + "_" + patronymic)
	}
	for _, candidate := range candidates {
		exists, err := taken(candidate + emailDomain)
		if err != nil {
			return "", err
		}
		if !exists {
			return candidate + emailDomain, nil
		}
	}
	base := candidates[0]
	for n := 2; n < 1000; n++ {
		candidate := fmt.Sprintf("%s%d%s", base, n, emailDomain)
		exists, err := taken(candidate)
		if err != nil {
			return "", err
		}
		if !exists {
			return candidate, nil
		}
	}
	return "", fmt.Errorf("could not create unique email address")
}
