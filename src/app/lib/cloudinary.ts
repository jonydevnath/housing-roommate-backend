import { createHash } from 'node:crypto'
import config from '../config'
import { HttpError } from '../utils/httpError'
import httpStatus from 'http-status'

type SignedUpload = {
    cloudName: string
    apiKey: string
    timestamp: number
    folder: string
    transformation: string
    allowedFormats: string
    signature: string
    uploadUrl: string
}

const sign = (params: Record<string, string | number>, secret: string) => {
    const payload = Object.keys(params)
        .sort()
        .map((key) => `${key}=${params[key]}`)
        .join('&')
    return createHash('sha1')
        .update(payload + secret)
        .digest('hex')
}

export const createCloudinaryUploadSignature = (): SignedUpload => {
    const { cloudinary_cloud_name, cloudinary_api_key, cloudinary_api_secret } =
        config
    if (
        !cloudinary_cloud_name ||
        !cloudinary_api_key ||
        !cloudinary_api_secret
    ) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Cloudinary upload configuration is missing',
        )
    }
    const timestamp = Math.floor(Date.now() / 1000)
    const params = {
        allowed_formats: 'jpg,jpeg,png,webp,avif',
        folder: 'rentit/listings',
        timestamp,
        transformation: 'c_limit,w_1600,q_auto',
    }
    return {
        cloudName: cloudinary_cloud_name,
        apiKey: cloudinary_api_key,
        timestamp,
        folder: params.folder,
        transformation: params.transformation,
        allowedFormats: params.allowed_formats,
        signature: sign(params, cloudinary_api_secret),
        uploadUrl: `https://api.cloudinary.com/v1_1/${cloudinary_cloud_name}/image/upload`,
    }
}

export const deleteCloudinaryImage = async (publicId: string) => {
    if (!publicId.startsWith('rentit/listings/')) {
        throw new HttpError(httpStatus.BAD_REQUEST, 'Invalid image publicId')
    }
    const { cloudinary_cloud_name, cloudinary_api_key, cloudinary_api_secret } =
        config
    if (
        !cloudinary_cloud_name ||
        !cloudinary_api_key ||
        !cloudinary_api_secret
    ) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Cloudinary upload configuration is missing',
        )
    }
    const timestamp = Math.floor(Date.now() / 1000)
    const params = { public_id: publicId, timestamp }
    const body = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: cloudinary_api_key,
        signature: sign(params, cloudinary_api_secret),
    })
    const res = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudinary_cloud_name}/image/destroy`,
        { method: 'POST', body },
    )
    if (!res.ok) {
        throw new Error(`Cloudinary delete failed with status ${res.status}`)
    }
}
