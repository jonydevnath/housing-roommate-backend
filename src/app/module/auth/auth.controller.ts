import type { Request, Response } from 'express'
import httpStatus from 'http-status'
import { catchAsync } from '../../utils/catchAsync'
import { HttpError } from '../../utils/httpError'
import { sendResponse } from '../../utils/sendResponse'
import { AuthService } from './auth.service'
import { googleLoginSchema, registerUserSchema } from './auth.validation'

const setAuthCookies = (
    res: Response,
    accessToken: string,
    refreshToken: string,
) => {
    res.cookie('accessToken', accessToken, {
        httpOnly: true,
        secure: false,
        sameSite: 'none',
        maxAge: 1000 * 60 * 60 * 24,
    })
    res.cookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: false,
        sameSite: 'none',
        maxAge: 1000 * 60 * 60 * 24 * 7,
    })
}

const getRequestUser = (req: Request) => {
    if (!req.user) {
        throw new HttpError(
            httpStatus.UNAUTHORIZED,
            'Authentication is required',
        )
    }
    return req.user
}

const registerUser = catchAsync(async (req: Request, res: Response) => {
    const payload = registerUserSchema.parse(req.body)
    const result = await AuthService.registerUser(payload)

    const { accessToken, refreshToken, user } = result

    setAuthCookies(res, accessToken, refreshToken)

    sendResponse(res, {
        statusCode: httpStatus.CREATED,
        success: true,
        message: 'User registered successfully',
        data: {
            accessToken,
            refreshToken,
            user,
        },
    })
})

const loginUser = catchAsync(async (req: Request, res: Response) => {
    const payload = req.body
    const result = await AuthService.loginUser(payload)
    const { accessToken, refreshToken } = result

    setAuthCookies(res, accessToken, refreshToken)

    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'User logged in successfully',
        data: {
            accessToken,
            refreshToken,
        },
    })
})

const getMe = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const result = await AuthService.getMe(user)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'User profile fetched successfully',
        data: result,
    })
})

const refreshToken = catchAsync(async (req: Request, res: Response) => {
    if (!req.cookies.refreshToken) {
        throw new Error('Refresh token is missing')
    }
    const result = await AuthService.refreshToken(req.cookies.refreshToken)
    const { accessToken, refreshToken: newRefreshToken } = result

    setAuthCookies(res, accessToken, newRefreshToken)

    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'New tokens generated successfully',
        data: {
            accessToken,
            refreshToken: newRefreshToken,
        },
    })
})

const googleLogin = catchAsync(async (req: Request, res: Response) => {
    const payload = googleLoginSchema.parse(req.body)
    const result = await AuthService.googleLogin(payload)
    const { accessToken, refreshToken } = result

    setAuthCookies(res, accessToken, refreshToken)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'User logged in successfully',
        data: { accessToken, refreshToken },
    })
})

const becomeLandlord = catchAsync(async (req: Request, res: Response) => {
    const user = getRequestUser(req)
    const result = await AuthService.becomeLandlord(user.userId)

    setAuthCookies(res, result.accessToken, result.refreshToken)
    sendResponse(res, {
        statusCode: httpStatus.OK,
        success: true,
        message: 'Landlord access enabled',
        data: result,
    })
})

export const AuthController = {
    registerUser,
    loginUser,
    getMe,
    refreshToken,
    googleLogin,
    becomeLandlord,
}
