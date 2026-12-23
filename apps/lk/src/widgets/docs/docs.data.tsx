import { Children, isValidElement, type ReactNode } from "react";
import { BookOpen, BriefcaseBusiness, ExternalLink as ExternalLinkIcon, LifeBuoy as LifeBuoyIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";

import { GuideStep } from "./guide-step.ui";
import { DocImage } from "./doc-image.ui";
import { TestingGuide } from "./testing-guide.ui";
import { EmployeeLoginGuide, PortalLoginGuide, StudentLoginGuide } from "./portal-login-guide.ui";
import { PortalOverviewGuide } from "./portal-overview-guide.ui";
import { PortalSectionGuide } from "./portal-section-guide.ui";

export interface DocEntry {
  id: string;
  title: string;
  summary?: string;
  content: ReactNode;
}

export interface DocGroup {
  title: string;
  items: DocEntry[];
}

export interface DocCategory {
  id: string;
  title: string;
  icon: LucideIcon;
  groups: DocGroup[];
}

export const DOCS: DocCategory[] = [
  {
    id: "portal",
    title: "Личный кабинет",
    icon: BookOpen,
    groups: [
      {
        title: "Знакомство с кабинетом",
        items: [
          {
            id: "portal-overview-guide",
            title: "Первое знакомство с личным кабинетом",
            summary: "Иллюстрированный обзор разделов и возможностей студента.",
            content: <PortalOverviewGuide />,
          },
        ],
      },
      {
        title: "Авторизация на портале",
        items: [
          {
            id: "portal-login-guide",
            title: "Выбор способа входа",
            summary: undefined,
            content: <PortalLoginGuide />,
          },
          {
            id: "portal-student-login-guide",
            title: "Вход для студентов",
            summary: "Подробные шаги входа по номеру зачётной книжки, смена пароля и помощь.",
            content: <StudentLoginGuide />,
          },
          {
            id: "portal-employee-login-guide",
            title: "Вход для сотрудников",
            summary: "Подробные шаги входа по рабочей почте через AD FS и помощь.",
            content: <EmployeeLoginGuide />,
          },
        ],
      },
      {
        title: "Инструкции по разделам",
        items: [
          {
            id: "portal-home-guide",
            title: "Главная личного кабинета",
            summary: "Где найти сервисы и как открыть нужный раздел.",
            content: <PortalSectionGuide section="home" />,
          },
          {
            id: "portal-profile-guide",
            title: "Профиль студента",
            summary: "Как проверить сведения профиля и что делать при ошибке.",
            content: <PortalSectionGuide section="profile" />,
          },
          {
            id: "portal-documents-guide",
            title: "Документы",
            summary: "Как открыть доступные документы и материалы.",
            content: <PortalSectionGuide section="documents" />,
          },
          {
            id: "portal-certificates-guide",
            title: "Заказ справки об обучении",
            summary: "Как подать заявку и проверить её статус.",
            content: <PortalSectionGuide section="certificates" />,
          },
          {
            id: "testing-guide",
            title: "Тестирование",
            summary: "Текущий контроль, экзамены и ГИА. Как пройти тест или назначить его студентам.",
            content: <TestingGuide />,
          },
          {
            id: "portal-dormitory-guide",
            title: "Дежурство в общежитии",
            summary: "Как посмотреть расписание и записаться на свободное время.",
            content: <PortalSectionGuide section="dormitory" />,
          },
          {
            id: "portal-analytics-guide",
            title: "Аналитика",
            summary: "Как просматривать доступные сводные данные и фильтры.",
            content: <PortalSectionGuide section="analytics" />,
          },
        ],
      },
    ],
  },
  {
    id: "staff",
    title: "Сотрудникам",
    icon: BriefcaseBusiness,
    groups: [
      {
        title: "Единый вход (SSO)",
        items: [
          {
            id: "staff-sso-guide",
            title: "Как войти в рабочую почту",
            summary: "Где указать полный адрес почты, а где — короткий логин.",
            content: (
              <div className="testing-guide-steps">
                <GuideStep number={1} title="Откройте Яндекс 360">
                  <p>Нажмите «Войти». Если открылась личная почта, выберите добавление аккаунта или откройте ссылку в приватной вкладке.</p>
                  <Button asChild size="lg">
                    <a href="https://360.yandex.ru" target="_blank" rel="noreferrer">
                      Открыть Яндекс 360
                      <ExternalLinkIcon aria-hidden />
                    </a>
                  </Button>
                  <DocImage n={1} alt="Кнопка входа на странице Яндекса" caption="Кнопка входа на странице Яндекса" />
                </GuideStep>
                <GuideStep number={2} title="Укажите рабочую почту">
                  <p>Выберите «Почта». В поле «Логин или email» введите адрес целиком, например ivanov_ii@fesmu.ru. Нажмите «Далее».</p>
                  <DocImage n={2} alt="Поле для полного адреса почты" caption="Поле для полного адреса почты" />
                  <DocImage
                    n={3}
                    alt="Проверьте окончание @fesmu.ru перед переходом дальше."
                    caption="Проверьте окончание @fesmu.ru перед переходом дальше."
                  />
                </GuideStep>
                <GuideStep number={3} title="Войдите через университет">
                  <p>
                    Дождитесь страницы «Доменная учётная запись». Если Яндекс просит пароль на своей странице, вернитесь назад и проверьте
                    адрес. Доменный пароль вводите только на странице университета.
                  </p>
                  <p>В поле «Логин» укажите часть адреса до знака @, например ivanov_ii. Введите рабочий пароль и нажмите «Войти».</p>
                  <DocImage n={4} alt="Форма входа университета с коротким логином" caption="Форма входа университета с коротким логином" />
                </GuideStep>
                <GuideStep number={4} title="Проверьте адрес в профиле">
                  <p>
                    Нажмите на аватар в почте. Убедитесь, что выбран адрес с окончанием @fesmu.ru. На чужом устройстве после работы выберите
                    «Выйти».
                  </p>
                  <DocImage n={5} alt="Рабочий адрес и выход из аккаунта" caption="Рабочий адрес и выход из аккаунта" />
                </GuideStep>
                <GuideStep number={5} title="Как обратиться в поддержку">
                  <p>
                    Укажите ФИО, рабочий логин и номер кабинета. Опишите, на каком шаге возникла ошибка. Приложите текст ошибки или снимок
                    экрана без личных данных. Не отправляйте пароль и коды подтверждения.
                  </p>
                  <Button asChild size="lg">
                    <a href="https://hd.fesmu.ru" target="_blank" rel="noreferrer">
                      Открыть Help Desk
                      <LifeBuoyIcon aria-hidden />
                    </a>
                  </Button>
                </GuideStep>
              </div>
            ),
          },
          {
            id: "staff-sso-problems",
            title: "Что делать, если не открывается рабочая почта",
            summary: "Найдите сообщение об ошибке и узнайте, как восстановить доступ.",
            content: (
              <div className="testing-guide-steps">
                <GuideStep number={1} title="Яндекс запрашивает пароль">
                  <p>Вернитесь к вводу почты. Укажите полный адрес с @fesmu.ru и дождитесь страницы университета.</p>
                </GuideStep>
                <GuideStep number={2} title="«Неверный логин или пароль»">
                  <p>
                    На странице университета уберите @fesmu.ru из логина. Проверьте язык клавиатуры, регистр букв и пробелы, которые мог
                    добавить телефон.
                  </p>
                  <DocImage n={4} alt="Поле логина на странице университета" caption="Введите часть адреса до знака @" />
                </GuideStep>
                <GuideStep number={3} title="«Сервис аутентификации временно недоступен»">
                  <p>
                    Повторите вход позже. Если ошибка повторяется, попросите поддержку проверить привязку рабочей почты к вашей учётной
                    записи.
                  </p>
                </GuideStep>
                <GuideStep number={4} title="«Пользователь не найден» или «Нет доступа к организации»">
                  <p>Попросите поддержку проверить ваш адрес и доступ к организации университета в Яндекс 360.</p>
                </GuideStep>
                <GuideStep number={5} title="Открывается другой аккаунт">
                  <p>Откройте ссылку в приватной вкладке браузера и войдите с рабочей почтой.</p>
                </GuideStep>
                <GuideStep number={6} title="Страница не загружается">
                  <p>Проверьте подключение к интернету и обновите страницу. Если другие сайты работают, сообщите об ошибке в поддержку.</p>
                </GuideStep>
                <GuideStep number={7} title="Как обратиться в поддержку">
                  <p>
                    Укажите ФИО, рабочий логин и номер кабинета. Опишите, на каком шаге возникла ошибка. Приложите текст ошибки или снимок
                    экрана без личных данных. Не отправляйте пароль и коды подтверждения.
                  </p>
                  <Button asChild size="lg">
                    <a href="https://hd.fesmu.ru" target="_blank" rel="noreferrer">
                      Открыть Help Desk
                      <LifeBuoyIcon aria-hidden />
                    </a>
                  </Button>
                </GuideStep>
              </div>
            ),
          },
        ],
      },
    ],
  },
];

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  return Children.toArray(node)
    .map((child) => {
      if (!isValidElement(child)) return nodeText(child);
      const props = child.props as {
        children?: ReactNode;
        alt?: string;
        caption?: string;
        title?: string;
        href?: string;
        "aria-label"?: string;
      };
      return [nodeText(props.children), props.alt, props.caption, props.title, props.href, props["aria-label"]].filter(Boolean).join(" ");
    })
    .join(" ");
}

export interface SearchableDoc extends DocEntry {
  category: DocCategory;
  group: DocGroup;
  searchText: string;
}

export const DOC_INDEX: SearchableDoc[] = DOCS.flatMap((category) =>
  category.groups.flatMap((group) =>
    group.items.map((entry) => ({
      ...entry,
      category,
      group,
      searchText: [category.title, category.id, group.title, entry.title, entry.summary, nodeText(entry.content)]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("ru-RU"),
    })),
  ),
);
