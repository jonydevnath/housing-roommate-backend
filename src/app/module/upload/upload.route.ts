import { Router } from 'express'
import { Role } from '../../../generated/prisma/enums'
import { auth } from '../../middleware/checkAuth'
import { UploadController } from './upload.controller'

const router = Router()

router.get(
    '/cloudinary/signature',
    auth(Role.LANDLORD, Role.TENANT),
    UploadController.getCloudinarySignature,
)

export const UploadRoutes = router
