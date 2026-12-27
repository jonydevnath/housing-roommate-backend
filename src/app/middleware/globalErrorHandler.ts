import type { NextFunction, Request, Response } from 'express'
import httpStatus from 'http-status'
import { ZodError } from 'zod'
import { Prisma } from '../../generated/prisma/client'
import config from '../config'
import { HttpError } from '../utils/httpError'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const globalErrorHandler = async (
    err: any,
    _req: Request,
    res: Response,
    _next: NextFunction,
) => {
    if (config.node_env === 'development') {
        console.log('Error from Global Error Handler', err)
    }

    let statusCode: number = httpStatus.INTERNAL_SERVER_ERROR
    let errorMessage = 'Internal server error'
    let errors: { field: string; message: string }[] = []

    if (err instanceof HttpError) {
        statusCode = err.statusCode
        errorMessage = err.message
    } else if (err instanceof ZodError) {
        statusCode = httpStatus.BAD_REQUEST
        errorMessage = 'Request validation failed'
        errors = err.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
        }))
    } else if (err instanceof Prisma.PrismaClientValidationError) {
        statusCode = httpStatus.BAD_REQUEST
        errorMessage =
            'You have provided incorrect field type or missing fields'
    } else if (err instanceof Prisma.PrismaClientKnownRequestError) {
        if (err.code === 'P2002') {
            statusCode = httpStatus.CONFLICT
            errorMessage = 'A record with these values already exists'
        } else if (err.code === 'P2003') {
            statusCode = httpStatus.BAD_REQUEST
            errorMessage = 'Foreign key constraint failed'
        } else if (err.code === 'P2025') {
            statusCode = httpStatus.NOT_FOUND
            errorMessage = 'The requested record was not found'
        }
    } else if (err instanceof Prisma.PrismaClientInitializationError) {
        if (err.errorCode === 'P1000') {
            errorMessage = 'Database authentication failed'
        } else if (err.errorCode === 'P1001') {
            errorMessage = 'Cannot reach the database server'
        }
    } else if (err instanceof Prisma.PrismaClientUnknownRequestError) {
        errorMessage = 'Error occurred during query execution'
    } else if (config.node_env === 'development' && err instanceof Error) {
        errorMessage = err.message
    }

    res.status(statusCode).json({
        success: false,
        statusCode,
        message: errorMessage,
        errors,
    })
}
