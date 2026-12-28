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
	schedulagrpc "dvgmu/schedula/internal/grpc"
	"dvgmu/schedula/internal/seed2026"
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
	internalToken := os.Getenv("INTERNAL_SERVICE_TOKEN")
	if strings.TrimSpace(internalToken) == "" {
		return errors.New("задайте INTERNAL_SERVICE_TOKEN для чтения MDM")
	}
	mdmInternal := connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("X-Internal-Service-Token", internalToken)
			return next(ctx, req)
		}
	})
	client := mdm.NewUserServiceClient(&http.Client{Timeout: 15 * time.Second}, url, connect.WithInterceptors(mdmInternal))
	groups, err := schedulagrpc.Students(client)(ctx)
	if err != nil {
		return errors.New("не удалось получить группы MDM")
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
