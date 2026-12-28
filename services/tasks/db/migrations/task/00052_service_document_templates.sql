-- +goose Up
CREATE TABLE service_document_templates (
    service_id BIGINT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
    template_id BIGINT NOT NULL REFERENCES document_templates(id)
);
CREATE INDEX service_document_templates_by_template ON service_document_templates (template_id, service_id);

WITH seeded AS (
    INSERT INTO document_templates(draft)
    SELECT jsonb_build_object(
        'title', 'Справка об обучении',
        'html', $html$<header>
  <div>МИНЗДРАВ&#160;&#160;&#160;РОССИИ</div>
  <div class="header-detail">федеральное государственное бюджетное<br>образовательное учреждение высшего образования</div>
  <div><b>«ДАЛЬНЕВОСТОЧНЫЙ ГОСУДАРСТВЕННЫЙ<br>МЕДИЦИНСКИЙ УНИВЕРСИТЕТ»<br>МИНИСТЕРСТВА ЗДРАВООХРАНЕНИЯ<br>РОССИЙСКОЙ ФЕДЕРАЦИИ<br>(ФГБОУ ВО ДВГМУ Минздрава России)</b></div>
  <div class="header-detail">Муравьева-Амурского ул., д. 35, г.Хабаровск, 680000<br>тел.&#160; (4212) 30-53-11; факс (4212) 32-55-92<br>Е-mail: rec@mail.fesmu.ru&#160;&#160; http://www.fesmu.ru</div>
  <div class="registration">ИНН 2721020896 КПП 272101001 ОГРН 1032700296078</div>
  <div class="reference">________________№ _______________<br>на № ___________от _______________</div>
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
<p class="order"><span class="order-label">Приказ №</span><span class="rule order-number">&#160;</span><span class="order-date-label">от</span>«<span class="rule blank">&#160;</span>»<span class="rule blank">&#160;</span><span class="rule blank year">&#160;</span></p>
<p>о зачислении в число студентов {{course}} курса на обучение за счёт средств {{fundingSource}}.</p>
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
.order { float: left; width: 107mm; text-align: left; }
.order-label, .order-date-label { display: inline-block; }
.order-label { width: 25mm; }
.order-date-label { width: 8.4mm; padding-left: 1.5mm; }
.order .blank { margin-left: 2mm; }
.order .year { margin-left: 9mm; }
.order-number { width: 12.4mm; }
.scholarship u { font-weight: bold; }
.scholarship-note { font-size: 9pt; margin: 1pt 0 7pt 25mm; }
.signature { clear: both; margin-top: 54pt; }
.dean { width: 52.8mm; }$css$,
        'fields', $fields$[
            {"name":"last_name","label":"Фамилия","type":"text","example":"Иванов"},
            {"name":"first_name","label":"Имя","type":"text","example":"Иван"},
            {"name":"patronymic","label":"Отчество","type":"text","example":"Иванович"},
            {"name":"birthday","label":"Дата рождения","type":"text","example":"15.04.2003"},
            {"name":"course","label":"Курс","type":"text","example":"3"},
            {"name":"attendanceForm","label":"Форма обучения","type":"text","example":"очной"},
            {"name":"specialty","label":"Код и наименование специальности","type":"text","example":"31.05.01 Лечебное дело"},
            {"name":"startDate","label":"Начало обучения","type":"text","example":"01.09.2023"},
            {"name":"endDate","label":"Окончание обучения","type":"text","example":"30.06.2029"},
            {"name":"normativeTerm","label":"Нормативный срок","type":"text","example":"6 лет"},
            {"name":"scholarship","label":"Стипендия","type":"choice","display":"underline","defaultValue":"yes","options":[
                {"code":"yes","label":"получает"},
                {"code":"no","label":"не получает"}
            ]},
            {"name":"fundingSource","label":"Источник финансирования","type":"text","example":"федерального бюджета"},
            {"name":"signature","label":"Должность подписанта","type":"text","example":"Декан лечебного факультета"},
            {"name":"dean","label":"Имя подписанта","type":"text","example":"И. И. Иванов"}
        ]$fields$::jsonb
    )
    WHERE NOT EXISTS (SELECT 1 FROM document_versions WHERE created_by = 'system:study-certificate')
    RETURNING id, draft
), published AS (
    INSERT INTO document_versions(template_id, version, snapshot, created_by)
    SELECT id, 1, draft, 'system:study-certificate' FROM seeded
    RETURNING template_id
)
INSERT INTO service_document_templates(service_id, template_id)
SELECT c.service_id, p.template_id
FROM certificate_services c
CROSS JOIN (
    SELECT template_id FROM published
    UNION ALL
    SELECT template_id FROM document_versions WHERE created_by = 'system:study-certificate'
) p
WHERE c.type_id = 6;

-- +goose Down
-- Keep the published template and its history.
DROP TABLE service_document_templates;
