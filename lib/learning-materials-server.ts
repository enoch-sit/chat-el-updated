import "server-only";
import { connectDB } from "@/lib/mongodb";
import { LearningMaterial, MATERIAL_AUDIENCES, type MaterialAudience } from "@/models/LearningMaterial";
import { ALL_SUBJECTS, type Subject } from "@/models/User";
import { uploadMaterialFile, deleteMaterialFile } from "@/lib/gridfs";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/upload-limits";
import { serializeMaterial, type MaterialDTO } from "@/lib/learning-materials";

/**
 * Adding a file to the learning-material pool, shared by
 * POST /api/admin/learning-materials and the remote MCP tool
 * upload_html_material. Callers do their own admin check.
 */

/** The fields a file and a link resource have in common. `null` when they pass. */
export function materialFieldError(subject: string, title: string, audience: string): string | null {
  if (!ALL_SUBJECTS.includes(subject as Subject)) return "科目無效";
  if (!title) return "標題不能為空";
  if (!MATERIAL_AUDIENCES.includes(audience as MaterialAudience)) return "對象無效";
  return null;
}

export interface CreateFileMaterialInput {
  buffer: Buffer;
  filename: string;
  contentType: string;
  subject: string;
  title: string;
  description: string;
  audience: string;
  uploadedBy: string;
}

export type CreateFileMaterialResult =
  | { ok: true; material: MaterialDTO }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Validate, store the bytes in GridFS, then write the metadata. If the metadata
 * write fails the GridFS file is deleted and the error rethrown.
 */
export async function createFileMaterial(input: CreateFileMaterialInput): Promise<CreateFileMaterialResult> {
  const { buffer, filename, contentType, subject, title, description, audience, uploadedBy } = input;

  if (buffer.length === 0) {
    return { ok: false, status: 400, error: "請選擇要上傳的檔案" };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: `檔案過大（上限 ${MAX_UPLOAD_LABEL}）` };
  }

  const invalid = materialFieldError(subject, title, audience);
  if (invalid) return { ok: false, status: 400, error: invalid };

  await connectDB();

  const fileId = await uploadMaterialFile(buffer, filename, contentType);
  try {
    const doc = await LearningMaterial.create({
      subject,
      title,
      description,
      audience,
      kind: "file",
      fileId,
      filename,
      contentType,
      size: buffer.length,
      uploadedBy,
    });
    return { ok: true, material: serializeMaterial(doc.toObject()) };
  } catch (err) {
    // Roll back the orphaned GridFS file if metadata creation failed.
    await deleteMaterialFile(fileId);
    throw err;
  }
}
