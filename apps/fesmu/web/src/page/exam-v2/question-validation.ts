import type { BankSection } from "@fesmu/contract/fesmu/exam/service/v2/exam_bank.service_pb";

export const sectionQuestions = (section: BankSection) => [...section.questions, ...section.topics.flatMap(topic => topic.questions)];

export type QuestionContent = {
    text: string;
    image?: string;
    answers: ReadonlyArray<{
        text: string;
        isCorrect: boolean;
    }>;
};
export function validateImportedTopic(questions: ReadonlyArray<QuestionContent>, section: string, topic: string) {
    questions.forEach((q, index) => {
        if (q.answers.filter(a => a.isCorrect).length !== 1) {
            throw new Error(`раздел «${section}», тема «${topic}», вопрос №${index + 1}: нужен ровно один правильный ответ. Пакет не добавлен.`);
        }
    });
}
