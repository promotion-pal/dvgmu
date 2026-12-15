import { createClient } from "@connectrpc/connect";
import { FileService } from "@fesmu/contract/file/service/file.service_pb";
import { DocumentRequestStatus, DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { DocumentRequest, File as StoredFile } from "@fesmu/contract/file/entity/file.entity_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const client = createClient(FileService, createAuthenticatedTransport(ENV.FILE));

export async function generateStudentDocument(userId: bigint, type: DocumentType, documentRequestId = 0n): Promise<StoredFile> {
  const response = await client.generateDocument({ userId, type, documentRequestId });
  if (!response.file) throw new Error("Файловый сервис не вернул созданную справку");
  return response.file;
}
export async function createDocumentRequest(type: DocumentType, quantity: number): Promise<DocumentRequest> {
  const response = await client.documentRequestCreate({ type, quantity });
  if (!response.request) throw new Error("File не вернул созданную заявку");
  return response.request;
}
export async function fetchMyDocumentRequests(): Promise<DocumentRequest[]> { return (await client.documentRequestFetchMine({})).requests; }
export async function fetchAllDocumentRequests(): Promise<DocumentRequest[]> { return (await client.documentRequestFetchAll({})).requests; }
export async function setDocumentRequestStatus(id: bigint, status: DocumentRequestStatus): Promise<DocumentRequest> {
  const response = await client.documentRequestSetStatus({ id, status });
  if (!response.request) throw new Error("File не вернул обновлённую заявку");
  return response.request;
}
export async function getStudyCertificateTemplate(): Promise<string> {
  return (await client.getStudyCertificateTemplate({})).content;
}
export async function saveStudyCertificateTemplate(content: string): Promise<void> {
  await client.saveStudyCertificateTemplate({ content });
}
export async function fetchUserDocuments(userId: bigint): Promise<StoredFile[]> { return (await client.fetchUserDocuments({ userId })).files; }
export async function downloadUserDocument(id: bigint): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const response of client.downloadDocument({ id })) chunks.push(response.chunkContent);
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
