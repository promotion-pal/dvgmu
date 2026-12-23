package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"connectrpc.com/connect"
	"dvgmu/schedula/internal/seed2026"
	"dvgmu/schedula/internal/service"
	directory "fesmu/contract/mdm/service"
	mdm "fesmu/contract/mdm/service/serviceconnect"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func main() {
	apply := flag.Bool("apply", false, "сохранить проверенные черновики осени 2026")
	flag.Parse()
	if err := run(*apply); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(apply bool) error {
	dsn, url := os.Getenv("SCHEDULA_SEED_DSN"), os.Getenv("PACKAGE_MDM")
	if strings.TrimSpace(dsn) == "" || strings.TrimSpace(url) == "" || flag.NArg() != 0 {
		return errors.New("задайте SCHEDULA_SEED_DSN и PACKAGE_MDM в окружении, допустимый флаг — -apply")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	client := mdm.NewUserDirectoryServiceClient(&http.Client{Timeout: 15 * time.Second}, url)
	response, err := client.UserDirectoryFetch(ctx, connect.NewRequest(&directory.UserDirectoryFetchRequest{
		ProfileKind: "student", ActiveStudentsOnly: true, IncludeFacets: true, Limit: 1,
	}))
	if err != nil || response.Msg.GetProfileKind() != "student" {
		return errors.New("не удалось получить группы MDM")
	}
	var groups []service.Group
	for _, g := range response.Msg.StudentFacets {
		groups = append(groups, service.Group{Code: g.Group, Course: g.Course, Faculty: g.FacultyCode, Count: g.Count})
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Discard, TranslateError: true})
	if err != nil {
		return errors.New("не удалось подключиться к БД Schedula")
	}
	pool, err := db.DB()
	if err != nil {
		return err
	}
	defer pool.Close()
	report, err := seed2026.Run(ctx, db, groups, apply, strings.Split(os.Getenv("SCHEDULA_PUBLIC_ARCHIVE_TERMS"), ",")...)
	if err != nil {
		return err
	}
	fmt.Printf("Групп %d, дисциплин %d, позиций нагрузки %d, циклов %d, черновиков %d. Остаток %d акад. ч.\n",
		report.Groups, report.Subjects, report.Items, report.Cycles, report.Events, report.UnplacedHours)
	fmt.Printf("План %d акад. ч. В сентябре %d черновиков без аудиторий и преподавателей (%d ч.). В календаре %d ч.\n", report.PlannedHours, report.SeptemberEvents, report.SeptemberHours, report.PlannedHours-report.UnplacedHours)
	fmt.Printf("Без преподавателя %d, без аудитории %d. Публикаций нет.\n", report.NoTeacher, report.NoRoom)
	if apply {
		fmt.Println("Транзакция зафиксирована.")
	} else {
		fmt.Println("Пробная загрузка прошла, транзакция отменена.")
	}
	return nil
}
