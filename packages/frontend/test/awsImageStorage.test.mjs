// AWS の写真の保存先を Vite で読み込み、偽の API につないで動かす。
// 実行: pnpm -F frontend test
import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const CDN = 'https://cdn.example.com';
let vite;
let AwsImageStorage;

before(async () => {
  process.env.VITE_CLOUDFRONT_DOMAIN = CDN;
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ({ AwsImageStorage } = await vite.ssrLoadModule('/src/infrastructure/aws/AwsImageStorage.ts'));
});
after(() => vite.close());

beforeEach(() => {
  // 本物の Lambda と同じく、photoId はファイル名を URL エンコードしたもの
  mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method !== 'POST') return new Response();
    const photoId = encodeURIComponent(JSON.parse(init.body).fileName);
    return Response.json({
      photoId,
      presignedUrl: 'https://s3.example.com/upload',
      imageUrl: `${CDN}/photos/castle-1/${photoId}`,
    });
  });
});

const jpeg = (name, content) => new File([content], name, { type: 'image/jpeg' });
const newStorage = () => new AwsImageStorage('castle-1', () => 'token');

test('同じ名前の写真を入れ直すと、photoId は同じまま（一覧で二重にならない）', async () => {
  const storage = newStorage();
  const before = await storage.save(jpeg('IMG_0001.jpg', '切り抜く前'));
  const after = await storage.save(jpeg('IMG_0001.jpg', '切り抜いた後'));
  assert.equal(before, after);
});

test('置き換えた直後は、前と違う URL を返す（画面に残った古い写真を使わせない）', async () => {
  const storage = newStorage();
  const id = await storage.save(jpeg('IMG_0001.jpg', '切り抜く前'));
  const before = await storage.getUrl(id);
  await storage.save(jpeg('IMG_0001.jpg', '切り抜いた後'));
  assert.notEqual(await storage.getUrl(id), before);
});

test('すでに表示している写真を置き換えたときも、URL が変わる', async () => {
  const storage = newStorage();
  const before = await storage.getUrl('IMG_0001.jpg');
  await storage.save(jpeg('IMG_0001.jpg', '切り抜いた後'));
  assert.notEqual(await storage.getUrl('IMG_0001.jpg'), before);
});

test('日本語や空白を含む名前でも、追加した直後と再読み込み後で同じ写真を指す', async () => {
  const storage = newStorage();
  const id = await storage.save(jpeg('姫路城 1.jpg', '天守'));
  const uploaded = new URL(await storage.getUrl(id));
  const reloaded = new URL(await newStorage().getUrl(id));
  assert.equal(uploaded.origin + uploaded.pathname, reloaded.origin + reloaded.pathname);
});
