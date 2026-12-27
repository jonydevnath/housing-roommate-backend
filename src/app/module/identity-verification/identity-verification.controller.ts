import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { catchAsync } from '../../utils/catchAsync'
import { HttpError } from '../../utils/httpError'
import { sendResponse } from '../../utils/sendResponse'
import { IdentityVerificationService } from './identity-verification.service'

const getUserId = (req: Request) => {
    if (!req.user) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Authentication is required',
        )
    }
    return req.user.userId
}

const startVerification = catchAsync(async (req: Request, res: Response) => {
    const result = await IdentityVerificationService.startVerification(
        getUserId(req),
    )
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: result.alreadyVerified
            ? 'Your identity is already verified'
            : 'Open the returned URL to complete identity verification',
        data: result,
    })
})

const getMyVerification = catchAsync(async (req: Request, res: Response) => {
    const result = await IdentityVerificationService.getMyVerification(
        getUserId(req),
    )
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Identity verification status fetched',
        data: result,
    })
})

const diditWebhook = catchAsync(async (req: Request, res: Response) => {
    if (!Buffer.isBuffer(req.body)) {
        throw new HttpError(
            httpStatus.BAD_REQUEST,
            'Expected a raw JSON webhook body',
        )
    }
    const result = await IdentityVerificationService.receiveWebhook(req.body, {
        timestamp: req.header('X-Timestamp'),
        signature: req.header('X-Signature-V2'),
        previousSignature: req.header('X-Signature-V2-Previous'),
    })
    res.status(httpStatus.OK).json({ success: true, ...result })
})

export const IdentityVerificationController = {
    startVerification,
    getMyVerification,
    diditWebhook,
}
