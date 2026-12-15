package faculty

import (
	"fmt"
	"testing"
)

func TestProgramAndDeanery(t *testing.T) {
	for program, faculty := range map[int32]int32{
		10: Medical, 11: Pharmacy, 20: Pediatric, 30: Dental, 40: Pharmacy,
		55: Humanities, 56: Humanities, 57: Humanities, 71: Humanities,
		60: College, 62: College, 64: College,
	} {
		book := fmt.Sprintf("%d26001", program)
		if ProgramFromRecordBook(book) != program || FromRecordBook(book) != faculty || Label(program) != Label(faculty) || Label(program) == "" {
			t.Errorf("%s: program %d, faculty %d, label %q", book, ProgramFromRecordBook(book), FromRecordBook(book), Label(program))
		}
	}
	if OfProgram(99) != Unknown || Label(99) != "" {
		t.Error("unknown code matched a faculty")
	}
}

func TestProgramRequiresValidRecordBook(t *testing.T) {
	for _, book := range []string{"11", "55260A1", "62123456", "10-2345"} {
		if ProgramFromRecordBook(book) != Unknown || FromRecordBook(book) != Unknown {
			t.Errorf("invalid book %q was assigned a faculty", book)
		}
	}
	if FromRecordBook(" 1126001 ") != Pharmacy {
		t.Error("valid book with spaces lost its faculty")
	}
}
