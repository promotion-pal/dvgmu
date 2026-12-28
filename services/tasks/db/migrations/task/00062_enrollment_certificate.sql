-- +goose Up
WITH target AS (
    SELECT service_id FROM certificate_services c
    WHERE type_id = 7 AND NOT EXISTS (
        SELECT 1 FROM service_document_templates b WHERE b.service_id = c.service_id
    )
), seeded AS (
    INSERT INTO document_templates(draft)
    SELECT jsonb_build_object(
        'title', 'Справка о зачислении',
        'html', $html$<header>
  <div>МИНЗДРАВ&#160;&#160;&#160;РОССИИ</div>
  <div class="header-detail">федеральное государственное бюджетное<br>образовательное учреждение высшего образования</div>
  <div><b>«ДАЛЬНЕВОСТОЧНЫЙ ГОСУДАРСТВЕННЫЙ<br>МЕДИЦИНСКИЙ УНИВЕРСИТЕТ»<br>МИНИСТЕРСТВА ЗДРАВООХРАНЕНИЯ<br>РОССИЙСКОЙ ФЕДЕРАЦИИ<br>(ФГБОУ ВО ДВГМУ Минздрава России)</b></div>
  <div class="header-detail">Муравьева-Амурского ул., д. 35, г.Хабаровск, 680000<br>тел.&#160; (4212) 30-53-11; факс (4212) 32-55-92<br>Е-mail: rec@mail.fesmu.ru&#160;&#160; http://www.fesmu.ru</div>
  <div class="registration">ИНН 2721020896 КПП 272101001 ОГРН 1032700296078</div>
  <div class="reference"><span class="rule reference-field">{{certificate_date}}&#160;</span> № <span class="rule reference-field">{{certificate_number}}&#160;</span><br>на № <span class="rule reference-number">{{reference_number}}&#160;</span> от <span class="rule reference-field">{{reference_date}}&#160;</span></div>
</header>
<h1>СПРАВКА</h1>
<table class="name-row">
  <tbody><tr><td class="issued-to">Выдана</td><td class="rule">{{last_name}} {{first_name}} {{patronymic}}&#160;&#160; {{birthday}} г.р.</td></tr></tbody>
</table>
<p class="note">(фамилия, имя, отчество, число, месяц, год рождения)</p>
<p>В том, что он (-а) обучается в федеральном государственном бюджетном образовательном учреждении высшего образования «Дальневосточный государственный медицинский</p>
<table class="study-row">
  <tbody><tr><td class="course-label">университет» Министерства здравоохранения Российской Федерации на</td><td class="rule course">{{course}}</td><td class="course-tail">курсе по</td></tr></tbody>
</table>
<p>{{attendanceForm}} форме обучения, по основной образовательной программе, предусмотренной ст.12 Федерального закона «Об образовании в Российской Федерации» по специальности</p>
<p class="rule specialty">{{specialty}}&#160;</p>
<p class="note specialty-note">(код и наименование специальности)</p>
<div class="dates">
  <p><span class="date-label">Начало обучения</span><span class="rule date">{{startDate}}&#160;</span><span class="rule blank">&#160;</span><span class="rule blank">&#160;</span></p>
  <p><span class="date-label">Окончание обучения</span><span class="rule date">{{endDate}}&#160;</span><span class="rule blank">&#160;</span><span class="rule blank">&#160;</span></p>
  <p><span class="term-label">Нормативный срок обучения</span><span class="rule term">{{normativeTerm}}&#160;</span></p>
</div>
<p class="scholarship">Стипендию <span data-option="scholarship:yes">получает</span>/<span data-option="scholarship:no">не получает</span></p>
<p class="scholarship-note">(нужное подчеркнуть)</p>
<p>Основание выдачи справки:</p>
<p class="order"><span class="order-label">Приказ №</span><span class="rule order-number">{{order_number}}&#160;</span><span class="order-date-label">от</span><span class="rule order-date">{{order_date}}&#160;</span> о зачислении в число студентов {{course}} курса на {{attendanceFormAccusative}} форму обучения за счёт средств {{fundingSource}}.</p>
<table class="signature">
  <tbody><tr><td>{{signature}}</td><td class="dean">{{dean}}</td></tr></tbody>
</table>$html$,
        'css', $css$@page { size: A4; margin: 20mm 12mm 20mm 30mm; }
body { margin: 0; font-family: "Times New Roman", "Liberation Serif", serif; font-size: 12pt; line-height: 1.24; }
header { width: 75mm; min-height: 67mm; font-size: 8pt; line-height: 1.15; text-align: center; }
.header-detail { font-size: 9pt; }
.registration, .reference { text-align: left; padding-left: 1.4mm; }
.reference { font-size: 12pt; }
h1 { margin: 0 0 6pt; font-size: 12pt; line-height: 1.15; text-align: center; }
p { margin: 0; text-align: justify; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
td { padding: 0; vertical-align: bottom; overflow-wrap: break-word; }
.rule { border-bottom: 0.5pt solid black; }
.name-row td { height: 7mm; padding-bottom: 5pt; }
.issued-to { width: 22.6mm; }
.note { font-size: 10pt; text-align: center; }
.study-row { margin-bottom: 7pt; }
.course-label { width: 134mm; }
.course { width: 12.45mm; text-align: center; }
.course-tail { padding-left: 1.5mm; }
.specialty { padding-left: 2mm; min-height: 21pt; }
.specialty-note { padding-left: 10mm; }
.dates { margin: 8pt 0 10pt; }
.dates p { margin-bottom: 2pt; text-align: left; }
.date-label, .term-label, .date, .term, .blank, .order-number { display: inline-block; }
.date-label { width: 55mm; }
.term-label { min-width: 55mm; }
.date, .blank { min-width: 10mm; }
.date, .term { text-align: center; }
.term { min-width: 7.5mm; }
.blank { margin-left: 4mm; }
.order { text-align: left; }
.order-label, .order-date-label { display: inline-block; }
.order-label { width: 25mm; }
.order-date-label { width: 8.4mm; padding-left: 1.5mm; }
.scholarship u { font-weight: bold; }
.scholarship-note { font-size: 9pt; margin: 1pt 0 7pt 25mm; }
.signature { margin-top: 54pt; }
.dean { width: 52.8mm; }
.reference-field, .reference-number, .order-date { display: inline-block; text-align: center; }
.reference-field { min-width: 26mm; }
.reference-number { min-width: 20mm; }
.order-date { min-width: 32mm; }
.order-number { min-width: 21mm; max-width: 65mm; text-align: center; overflow-wrap: break-word; }$css$,
        'fields', $fields$[
            {"name":"last_name","label":"Фамилия","type":"text","example":"Иванов","mdmKey":"last_name"},
            {"name":"first_name","label":"Имя","type":"text","example":"Иван","mdmKey":"first_name"},
            {"name":"patronymic","label":"Отчество","type":"text","example":"Иванович","mdmKey":"patronymic"},
            {"name":"birthday","label":"Дата рождения","type":"text","example":"15.04.2003","mdmKey":"birthday"},
            {"name":"course","label":"Курс","type":"text","example":"3","mdmKey":"course"},
            {"name":"attendanceForm","label":"Форма обучения","type":"text","example":"очной","mdmKey":"attendanceForm"},
            {"name":"specialty","label":"Код и наименование специальности","type":"text","example":"31.05.01 Лечебное дело","mdmKey":"specialty"},
            {"name":"startDate","label":"Начало обучения","type":"text","example":"01.09.2023","mdmKey":"startDate"},
            {"name":"endDate","label":"Окончание обучения","type":"text","example":"30.06.2029","mdmKey":"endDate"},
            {"name":"normativeTerm","label":"Нормативный срок","type":"text","example":"6 лет","mdmKey":"normativeTerm"},
            {"name":"scholarship","label":"Стипендия","type":"choice","display":"underline","options":[{"code":"yes","label":"получает"},{"code":"no","label":"не получает"}]},
            {"name":"fundingSource","label":"Источник финансирования","type":"text","example":"федерального бюджета","mdmKey":"fundingSource"},
            {"name":"signature","label":"Должность подписанта","type":"text","example":"Декан лечебного факультета","mdmKey":"signature"},
            {"name":"dean","label":"Имя подписанта","type":"text","example":"И. И. Иванов","mdmKey":"dean"},
            {"name":"attendanceFormAccusative","label":"Форма обучения в винительном падеже","type":"text","mdmKey":"attendanceFormAccusative","example":"очную"},
            {"name":"certificate_date","label":"Дата справки","type":"date","example":"2026-12-18","sourceKey":"registry.date","required":true},
            {"name":"certificate_number","label":"Номер справки","type":"text","maxLength":32,"example":"ТЕСТ-17","sourceKey":"registry.number","required":true},
            {"name":"reference_number","label":"Номер входящего запроса","type":"text","maxLength":32,"example":"ТЕСТ-8"},
            {"name":"reference_date","label":"Дата входящего запроса","type":"date","example":"2026-12-16"},
            {"name":"order_number","label":"Номер приказа","type":"text","maxLength":32,"example":"ТЕСТ-42","required":true},
            {"name":"order_date","label":"Дата приказа","type":"date","example":"2026-08-28","required":true}
        ]$fields$::jsonb
    )
    FROM target
    WHERE NOT EXISTS (SELECT 1 FROM document_versions WHERE created_by = 'system:enrollment-certificate')
    RETURNING id, draft
), published AS (
    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    SELECT id, 1, draft, 'system:enrollment-certificate' FROM seeded
    RETURNING template_id
)
INSERT INTO service_document_templates(service_id, template_id, draft, published)
SELECT target.service_id, published.template_id, TRUE, TRUE FROM target CROSS JOIN published;

-- +goose Down
-- Keep the published template and its history.
SELECT 1;
