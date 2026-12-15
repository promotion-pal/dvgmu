import assert from "node:assert/strict";

async function request(path, body, expected = 200) {
    const response = await fetch("http://" + path, {
        signal: AbortSignal.timeout(10000),
        ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    assert.equal(response.status, expected, path + " HTTP " + response.status);
    return response.status === 204 ? null : response.json();
}

for (const service of ["facilities", "schedula"]) {
    await request(service + ":4000/healthz", undefined, 204);
}
await request("tickets:4000/contract.tickets.service.TicketDormitoryService/TicketDormitoryFetch", {});
await request("analytics:4000/contract.analytics.service.AnalyticService/AnalyticByID", { id: "99999999" }, 404);
await request("tasks:4052/tasks.service.TaskService/GetMyTaskAccess", {}, 401);

const profile = {
    user: { id: "77", firstName: "Тест", lastName: "Пример" },
    student: { userId: "77", group: "10101", recordBook: "1026998", course: 1, educationForm: 1 },
};
for (const type of ["STUDY_CERTIFICATE", "APPLICATION_CERTIFICATE_ENROLLMENT"]) {
    const doc = await request("file:4000/contract.file.service.FilesService/FileGenerate", {
        type: "FILE_GENERATE_TYPE_WORD_GEN_" + type, profile,
    });
    assert.equal(doc.success, true, type + " " + (doc.message ?? ""));
    const content = Buffer.from(doc.content, "base64");
    assert.equal(content.length, Number(doc.file.fileSize));
    assert.equal(content.readUInt32LE(0), 0x04034b50);
}
console.log("Facilities, Schedula, Tickets, Analytics, Tasks, File OK");
