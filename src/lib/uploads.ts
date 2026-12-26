/**
 * File Upload Utility
 * Handles file uploads to local storage or cloud providers
 * Can be configured to use AWS S3, CloudFlare R2, or local filesystem
 */

import { randomUUID } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

// Upload provider type
type UploadProvider = 'local' | 's3' | 'r2'

const UPLOAD_PROVIDER = (process.env.UPLOAD_PROVIDER || 'local') as UploadProvider
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads'
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || '10485760', 10) // 10MB default

function getS3Client(provider: 's3' | 'r2'): S3Client {
  if (provider === 'r2') {
    const accountId = process.env.R2_ACCOUNT_ID
    const accessKeyId = process.env.R2_ACCESS_KEY_ID
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY

    if (!accountId || !accessKeyId || !secretAccessKey) {
      throw new Error('R2 storage is not configured')
    }

    return new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    })
  }

  const accessKeyId = process.env.S3_ACCESS_KEY_ID
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY

  if (!accessKeyId || !secretAccessKey) {
    throw new Error('S3 storage is not configured')
  }

  return new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: { accessKeyId, secretAccessKey },
  })
}

function getStorageBucket(provider: 's3' | 'r2'): string {
  const bucket = provider === 'r2'
    ? process.env.R2_BUCKET
    : process.env.S3_BUCKET

  if (!bucket) {
    throw new Error(`${provider.toUpperCase()} storage bucket is not configured`)
  }
  return bucket
}

async function optimizeUpload(file: File): Promise<{
  buffer: Buffer
  mimeType: string
  size: number
  filename: string
}> {
  let buffer = Buffer.from(await file.arrayBuffer())
  let finalMimeType = file.type
  let finalSize = file.size
  let filename = generateFilename(file.name)

  if (file.type.startsWith('image/')) {
    filename = filename.replace(path.extname(filename), '.webp')
    try {
      const pipeline = sharp(buffer)
      const metadata = await pipeline.metadata()

      if (metadata.width && metadata.width > 1200) {
        pipeline.resize(1200, null, { withoutEnlargement: true })
      }

      const optimizedBuffer = await pipeline.webp({ quality: 80 }).toBuffer()
      buffer = optimizedBuffer
      finalMimeType = 'image/webp'
      finalSize = optimizedBuffer.length
    } catch (sharpErr) {
      console.error('Sharp optimization failed, using raw buffer:', sharpErr)
    }
  }

  return { buffer, mimeType: finalMimeType, size: finalSize, filename }
}

// Allowed file types by category
export const allowedFileTypes = {
  images: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
  documents: ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  spreadsheets: ['application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'],
  all: ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf', 'application/msword', 
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'],
}

export interface UploadResult {
  success: boolean
  url?: string
  key?: string
  filename?: string
  size?: number
  mimeType?: string
  error?: string
}

export interface UploadOptions {
  allowedTypes?: string[]
  maxSize?: number
  folder?: string
}

export function isValidUploadFolder(folder: string): boolean {
  return folder.split('/').every(segment =>
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(segment)
  )
}

/**
 * Validate file before upload
 */
function validateFile(
  file: File,
  options: UploadOptions = {}
): { valid: boolean; error?: string } {
  const maxSize = options.maxSize || MAX_FILE_SIZE
  const allowedTypes = options.allowedTypes || allowedFileTypes.all

  if (file.size > maxSize) {
    return { valid: false, error: `File too large. Maximum size is ${Math.round(maxSize / 1024 / 1024)}MB` }
  }

  if (!allowedTypes.includes(file.type)) {
    return { valid: false, error: `File type not allowed. Allowed: ${allowedTypes.join(', ')}` }
  }

  return { valid: true }
}

/**
 * Generate a unique filename
 */
function generateFilename(originalName: string): string {
  const ext = path.extname(originalName)
  const uuid = randomUUID()
  return `${uuid}${ext}`
}

/**
 * Upload to local filesystem
 */
async function uploadLocal(
  file: File,
  folder: string = 'general'
): Promise<UploadResult> {
  const uploadPath = path.join(UPLOAD_DIR, folder)
  
  // Ensure directory exists
  if (!fs.existsSync(uploadPath)) {
    fs.mkdirSync(uploadPath, { recursive: true })
  }

  const optimized = await optimizeUpload(file)
  const filename = optimized.filename

  const filepath = path.join(uploadPath, filename)
  
  try {
    fs.writeFileSync(filepath, optimized.buffer)
    
    return {
      success: true,
      url: `/uploads/${folder}/${filename}`,
      key: `${folder}/${filename}`,
      filename,
      size: optimized.size,
      mimeType: optimized.mimeType,
    }
  } catch (error) {
    return {
      success: false,
      error: `Failed to save file: ${error}`,
    }
  }
}

/**
 * Upload to S3 or Cloudflare R2 using the S3 API
 */
async function uploadToCloud(
  file: File,
  folder: string = 'general',
  provider: 's3' | 'r2'
): Promise<UploadResult> {
  try {
    const optimized = await optimizeUpload(file)
    const key = `${folder}/${optimized.filename}`
    const bucket = getStorageBucket(provider)
    const client = getS3Client(provider)

    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: optimized.buffer,
      ContentType: optimized.mimeType,
      ContentLength: optimized.size,
      CacheControl: 'public,max-age=31536000,immutable',
    }))

    const publicBaseUrl = provider === 'r2'
      ? process.env.R2_PUBLIC_URL
      : process.env.S3_PUBLIC_URL
    const url = publicBaseUrl
      ? `${publicBaseUrl.replace(/\/$/, '')}/${key}`
      : await getSignedObjectUrl(client, bucket, key)

    return {
      success: true,
      url,
      key,
      filename: optimized.filename,
      size: optimized.size,
      mimeType: optimized.mimeType,
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to upload file',
    }
  }
}

async function getSignedObjectUrl(
  client: S3Client,
  bucket: string,
  key: string,
  expiresIn: number = 900
): Promise<string> {
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn }
  )
}

/**
 * Main upload function
 */
export async function uploadFile(
  file: File,
  options: UploadOptions = {}
): Promise<UploadResult> {
  // Validate
  const validation = validateFile(file, options)
  if (!validation.valid) {
    return { success: false, error: validation.error }
  }

  const folder = options.folder || 'general'
  if (!isValidUploadFolder(folder)) {
    return { success: false, error: 'Invalid upload folder' }
  }

  // Upload based on provider
  switch (UPLOAD_PROVIDER) {
    case 's3':
      return uploadToCloud(file, folder, 's3')
    case 'r2':
      return uploadToCloud(file, folder, 'r2')
    case 'local':
    default:
      return uploadLocal(file, folder)
  }
}

/**
 * Upload multiple files
 */
export async function uploadFiles(
  files: File[],
  options: UploadOptions = {}
): Promise<UploadResult[]> {
  return Promise.all(files.map(file => uploadFile(file, options)))
}

/**
 * Delete a file by key
 */
export async function deleteFile(key: string): Promise<boolean> {
  if (!isValidUploadFolder(key)) {
    return false
  }

  if (UPLOAD_PROVIDER === 'local') {
    const filepath = path.join(UPLOAD_DIR, key)
    const resolvedUploadDir = path.resolve(UPLOAD_DIR)
    if (!path.resolve(filepath).startsWith(`${resolvedUploadDir}${path.sep}`)) {
      return false
    }
    try {
      if (fs.existsSync(filepath)) {
        fs.unlinkSync(filepath)
        return true
      }
    } catch (error) {
      console.error('Failed to delete file:', error)
    }
  } else if (UPLOAD_PROVIDER === 's3' || UPLOAD_PROVIDER === 'r2') {
    try {
      const bucket = getStorageBucket(UPLOAD_PROVIDER)
      const client = getS3Client(UPLOAD_PROVIDER)
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      return true
    } catch (error) {
      console.error('Failed to delete cloud file:', error)
    }
  }
  return false
}

/**
 * Get file URL
 */
export async function getFileUrl(key: string): Promise<string> {
  if (!isValidUploadFolder(key)) {
    throw new Error('Invalid file key')
  }

  if (UPLOAD_PROVIDER === 'local') {
    return `/uploads/${key}`
  }
  if (UPLOAD_PROVIDER === 's3' || UPLOAD_PROVIDER === 'r2') {
    const publicBaseUrl = UPLOAD_PROVIDER === 'r2'
      ? process.env.R2_PUBLIC_URL
      : process.env.S3_PUBLIC_URL
    if (publicBaseUrl) {
      return `${publicBaseUrl.replace(/\/$/, '')}/${key}`
    }

    const bucket = getStorageBucket(UPLOAD_PROVIDER)
    const client = getS3Client(UPLOAD_PROVIDER)
    return getSignedObjectUrl(client, bucket, key)
  }
  return `/uploads/${key}`
}
