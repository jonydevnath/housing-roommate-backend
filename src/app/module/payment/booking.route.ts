import { Router } from 'express'
import { Role } from '../../../generated/prisma/enums'
import { auth } from '../../middleware/checkAuth'
import { PaymentController } from './payment.controller'

const router = Router()
const renterRoles = [Role.TENANT, Role.LANDLORD]

router.get('/mine', auth(...renterRoles), PaymentController.getMyBookings)
router.post('/', auth(...renterRoles), PaymentController.createBookingPayment)
router.get('/:id', auth(...renterRoles), PaymentController.getBooking)
router.post(
    '/:id/outcome',
    auth(...renterRoles),
    PaymentController.submitBookingOutcome,
)

export const BookingRoutes = router
