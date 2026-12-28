import { Router } from 'express'
import { Role } from '../../../generated/prisma/enums'
import { auth } from '../../middleware/checkAuth'
import { PaymentController } from './payment.controller'

const router = Router()
const renterRoles = [Role.TENANT, Role.LANDLORD]

router.post(
    '/contact-access',
    auth(...renterRoles),
    PaymentController.createContactAccessPayment,
)
router.post(
    '/contact-access/reports',
    auth(...renterRoles),
    PaymentController.reportContactAccess,
)
router.get('/stripe/return', PaymentController.stripeReturn)
router.get('/:id', auth(...renterRoles), PaymentController.getPayment)

export const PaymentRoutes = router
export const StripeWebhookRoutes = Router()
StripeWebhookRoutes.post('/', PaymentController.stripeWebhook)
