import { Router } from 'express'
import { Role } from '../../../generated/prisma/enums'
import { auth } from '../../middleware/checkAuth'
import { IdentityVerificationController } from './identity-verification.controller'

export const IdentityVerificationRoutes = Router()

IdentityVerificationRoutes.post(
    '/start',
    auth(Role.ADMIN, Role.LANDLORD, Role.TENANT),
    IdentityVerificationController.startVerification,
)
IdentityVerificationRoutes.get(
    '/me',
    auth(Role.ADMIN, Role.LANDLORD, Role.TENANT),
    IdentityVerificationController.getMyVerification,
)

export const DiditWebhookRoutes = Router()
DiditWebhookRoutes.post('/', IdentityVerificationController.diditWebhook)
