import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { createCloudinaryUploadSignature } from '../../lib/cloudinary'
import { catchAsync } from '../../utils/catchAsync'
import { sendResponse } from '../../utils/sendResponse'

const getCloudinarySignature = catchAsync(
    async (_req: Request, res: Response) => {
        const data = createCloudinaryUploadSignature()
        sendResponse(res, {
            statusCode: httpStatus.OK,
            success: true,
            message: 'Cloudinary upload signature created',
            data,
        })
    },
)

export const UploadController = { getCloudinarySignature }
