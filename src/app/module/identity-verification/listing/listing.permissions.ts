import { ListingType, Role } from '../../../../generated/prisma/enums'

export const canCreateListing = (roles: Role[], type: ListingType) =>
    type === ListingType.ROOMMATE || roles.includes(Role.LANDLORD)
