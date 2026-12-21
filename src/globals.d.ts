/**
 * globals.d.ts - 全局类型声明
 *
 * 本项目 4 个源文件是 UMD 全局脚本（无 import/export），靠 <script> 顺序加载、
 * 挂载到 window/globalThis。此文件声明它们暴露的公共契约与共享数据结构，
 * 供类型检查与 AI 编码使用；不产出任何 JS。
 */

// 浏览器 Network Information API（部分 lib.dom 版本未包含）
interface Navigator {
  connection?: { saveData?: boolean; effectiveType?: string; [k: string]: any };
}

// ---- Node 侧最小声明（s3.js 的 UMD 回退分支用到 require/module；不引入 @types/node）----
declare function require(id: string): any;
declare const module: { exports: any } | undefined;
declare const exports: any;

// ---- 连接配置 ----
interface R2ConfigItem {
  id?: string;
  name?: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucket: string;
  publicUrl?: string;
  customDomain?: string;
  capacityGB?: string | number;
}

interface R2ConfigField {
  key: keyof R2ConfigItem | string;
  label: string;
  required: boolean;
  placeholder?: string;
  secret?: boolean;
}

interface R2ValidationResult {
  ok: boolean;
  errors: Record<string, string>;
}

interface R2ConfigAPI {
  FIELDS: R2ConfigField[];
  blank(): R2ConfigItem;
  loadAll(): R2ConfigItem[];
  getActive(): R2ConfigItem | null;
  upsert(cfg: any): R2ConfigItem;
  remove(id: string): R2ConfigItem[];
  clearAll(): void;
  setActive(id: string): void;
  validate(cfg: any): R2ValidationResult;
  publicUrlOf(cfg: R2ConfigItem, key: string): string | null;
  exportJson(): string;
  importJson(text: string): number;
}

// ---- SigV4 ----
interface SigV4SignOptions {
  method?: string;
  url: string | URL;
  headers?: Record<string, string>;
  payloadHash?: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  service?: string;
  date?: Date;
}

interface SigV4SignResult {
  authorization: string;
  headers: Record<string, string>;
}

interface SigV4PresignOptions {
  method?: string;
  url: string | URL;
  expires?: number;
  queryParams?: Record<string, string | number>;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  service?: string;
  date?: Date;
}

interface SigV4API {
  uriEncode(str: string, encodeSlash?: boolean): string;
  sha256Hex(data: string | Uint8Array | ArrayBuffer): Promise<string>;
  hmac(key: string | Uint8Array | ArrayBuffer, data: string | Uint8Array | ArrayBuffer): Promise<string>;
  sign(opts: SigV4SignOptions): Promise<SigV4SignResult>;
  presign(opts: SigV4PresignOptions): Promise<string>;
  EMPTY_SHA256: string;
}

// ---- S3 列表条目 ----
interface S3ListedObject {
  name: string;
  size: number;
  isFolder: boolean;
  lastModified: string | null;
  meta: Record<string, string>;
  etag?: string;
}

interface S3ListResult {
  items: S3ListedObject[];
  truncated: boolean;
  nextContinuationToken: string | null;
}

interface S3ClientOptions {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucket: string;
  region?: string;
}

interface S3DeleteResult {
  deleted: string[];
  failed: string[];
}

interface S3CopyResult {
  srcKey: string;
  dstKey: string;
}

interface S3PutResult {
  key: string;
  name: string;
}

interface S3MultipartResult extends S3PutResult {
  parts: number;
}

interface S3UploadEntry {
  key: string;
  body: Blob | Uint8Array | ArrayBuffer | string;
  size?: number;
  filename?: string;
  contentType?: string;
}

// ---- 全局对象（UMD 挂载结果）----
declare var SigV4: SigV4API;

/** S3Client 实例方法契约（消费方视角，供 app.js 与 AI 编码参考） */
interface IS3Client {
  cfg: { accessKeyId: string; secretAccessKey: string; endpoint: string; bucket: string; region: string };
  list(opts?: { prefix?: string; delimiter?: string; continuationToken?: string | null; maxKeys?: number }): Promise<S3ListResult>;
  listEach(prefix: string, onPage: (result: S3ListResult) => void | Promise<void>, opts?: Record<string, any>): Promise<void>;
  head(key: string): Promise<{ size: number; lastModified: string; meta: Record<string, string> } | null>;
  get(key: string): Promise<Blob>;
  put(key: string, body: Blob | Uint8Array | ArrayBuffer | string, extra?: Record<string, string>): Promise<S3PutResult>;
  putWithProgress(key: string, body: Blob | Uint8Array | ArrayBuffer | string, extra: Record<string, string> | undefined, onProgress: (pct: number) => void): Promise<S3PutResult>;
  putLarge(key: string, file: File, extra: Record<string, string> | undefined, onProgress: (pct: number) => void): Promise<S3MultipartResult>;
  uploadSmart(key: string, body: Blob | File, extra: Record<string, string> | undefined, onProgress: (pct: number) => void): Promise<S3PutResult | S3MultipartResult>;
  remove(keys: string[], onProgress?: (done: number, total: number) => void): Promise<S3DeleteResult>;
  copy(srcKey: string, dstKey: string): Promise<S3CopyResult>;
  mkdir(path: string): Promise<void>;
  presignedGetUrl(key: string, opts?: Record<string, any>): Promise<string>;
  objURL(key: string): string;
  [method: string]: any;
}

interface S3ClientConstructor {
  new (opts: S3ClientOptions): IS3Client;
  S3Error(message: string, status?: number, xml?: string, code?: string | null): Error;
  encodeKey(key: string): string;
  parseListing(xml: string): S3ListResult;
  xmlUnescape(str: string): string;
  [member: string]: any;
}

declare var S3Client: S3ClientConstructor;
declare var R2Config: R2ConfigAPI;
