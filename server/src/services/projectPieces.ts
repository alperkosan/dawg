/** The pieces of a project above the request limit. They wait in the database, not in the file storage: while that is down, a project can still be saved. */
import { getDatabase } from './database.js';
import { checkedChunk, chunkCount, MAX_PROJECT_SIZE } from './chunkedUpload.js';
import { BadRequestError } from '../utils/errors.js';

export async function savePiece(userId: string, uploadId: string, indexParam: string, body: unknown): Promise<void> {
  const { index, chunk } = checkedChunk(indexParam, MAX_PROJECT_SIZE, body);
  const db = getDatabase();
  // Of saves that broke off
  await db.query("DELETE FROM project_pieces WHERE created_at < NOW() - INTERVAL '1 hour'");
  await db.query(
    `INSERT INTO project_pieces (user_id, upload_id, piece, data) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, upload_id, piece) DO UPDATE SET data = EXCLUDED.data, created_at = NOW()`,
    [userId, uploadId, index, chunk]);
}

/** Joins the pieces of this user and removes them. */
export async function takePieces(userId: string, uploadId: string, size: number): Promise<Buffer> {
  const { rows } = await getDatabase().query<{ piece: number; data: Buffer }>(
    'DELETE FROM project_pieces WHERE user_id = $1 AND upload_id = $2 RETURNING piece, data', [userId, uploadId]);
  const file = Buffer.concat(rows.sort((a, b) => a.piece - b.piece).map((row) => row.data));
  if (rows.length !== chunkCount(size) || file.length !== size) {
    throw new BadRequestError(`Upload is incomplete: ${file.length} of ${size} bytes`);
  }
  return file;
}
