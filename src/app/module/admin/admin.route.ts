import { Router } from 'express'
import { Role } from '../../../generated/prisma/enums'
import { auth } from '../../middleware/checkAuth'
import { AdminController } from './admin.controller'

const router = Router()

router.use(auth(Role.ADMIN))
router.get('/users', AdminController.getUsers)
router.patch('/users/:id/review', AdminController.reviewUser)
router.patch('/users/:id/status', AdminController.updateUserStatus)
router.get('/listings', AdminController.getListings)
router.patch('/listings/:id/status', AdminController.updateListingStatus)
router.get('/audit-logs', AdminController.getAuditLogs)
router.get('/payment-settings', AdminController.getPaymentSettings)
router.patch('/payment-settings', AdminController.updatePaymentSettings)
router.get('/contact-access-reports', AdminController.getContactAccessReports)
router.patch(
    '/contact-access-reports/:id',
    AdminController.reviewContactAccessReport,
)

export const AdminRoutes = router
