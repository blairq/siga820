/**
 * Cliente liviano para Google Drive API v3 (100% Web Standards `fetch()`).
 * Permite autoconfigurar la carpeta Home (`SIGA 820 - Home`), crear el árbol
 * de subdirectorios para PDFs e imágenes, y obtener el link directo `webViewLink`.
 */

export interface DriveFolderInfo {
  id: string;
  name: string;
  webViewLink: string;
}

export interface GoogleDriveConnection {
  connected: boolean;
  mode: 'google-drive' | 'demo-drive' | 'none';
  email: string | null;
  refreshToken: string | null;
  rootFolderId: string | null;
  rootFolderName: string;
  webViewLink: string | null;
  connectedAt: string | null;
}

export const DRIVE_SUBFOLDERS = [
  'imagenes',
  'pdfs',
  'pdfs/legajos',
  'pdfs/programas',
  'pdfs/catedras',
  'pdfs/institucional',
  'pdfs/academica',
  'tmp',
  'logs',
  'backups',
] as const;

export async function refreshGoogleAccessToken(params: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: params.clientId,
      client_secret: params.clientSecret,
      refresh_token: params.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`No se pudo renovar el token de Google Drive (${res.status}): ${text.slice(0, 160)}`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Google OAuth no devolvió access_token.');
  }
  return data.access_token;
}

export async function ensureDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string | null,
): Promise<DriveFolderInfo> {
  const escapedName = name.replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentClause}`;

  const searchUrl = new URL('https://www.googleapis.com/drive/v3/files');
  searchUrl.searchParams.set('q', q);
  searchUrl.searchParams.set('fields', 'files(id,name,webViewLink)');
  searchUrl.searchParams.set('pageSize', '1');

  const searchRes = await fetch(searchUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (searchRes.ok) {
    const found = (await searchRes.json()) as { files?: DriveFolderInfo[] };
    if (found.files && found.files.length > 0) {
      const f = found.files[0];
      return {
        id: f.id,
        name: f.name,
        webViewLink: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}`,
      };
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.folder',
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    },
  );
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`No se pudo crear la carpeta "${name}" en Google Drive: ${errText.slice(0, 180)}`);
  }
  const created = (await createRes.json()) as DriveFolderInfo;
  return {
    id: created.id,
    name: created.name,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

export async function ensureDriveFolderTree(
  accessToken: string,
  rootFolderId: string,
  relativePaths: readonly string[] = DRIVE_SUBFOLDERS,
): Promise<string[]> {
  const folderIdByPath = new Map<string, string>([['', rootFolderId]]);
  const created: string[] = [];

  for (const rel of relativePaths) {
    const parts = rel.split('/').filter(Boolean);
    let currentPath = '';
    let parentId = rootFolderId;
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const cached = folderIdByPath.get(currentPath);
      if (cached) {
        parentId = cached;
        continue;
      }
      const folder = await ensureDriveFolder(accessToken, part, parentId);
      folderIdByPath.set(currentPath, folder.id);
      parentId = folder.id;
      created.push(currentPath);
    }
  }
  return created;
}
