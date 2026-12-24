import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { businessWriteBlockResponse } from '@/lib/commercial-permissions'
import { parseSchedule } from '@/lib/schedule'
import { extractMotionConfigFromPage, embedMotionConfigInSchedule } from '@/lib/motion-presets'
import {
  extractBookingLinkConfig,
  embedBookingLinkConfigInSchedule,
  sortBarbersByOrder,
} from '@/lib/booking-link-config'
import { sanitizeGalleryItem } from '@/lib/gallery'

export async function GET() {
  const session = await getSession()
  if (!session || !session.businessId || (session.role !== 'OWNER' && session.role !== 'SUPER_ADMIN')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  try {
    const business = await prisma.business.findUnique({
      where: { id: session.businessId },
      include: {
        page: true,
        barbers: { where: { status: 'ACTIVE' } },
        services: { where: { isActive: true }, orderBy: { category: 'asc' } }
      }
    })

    if (!business) {
      return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })
    }

    const bookingLinkConfig = extractBookingLinkConfig(business.page, business)
    const sortedBarbers = sortBarbersByOrder(business.barbers, bookingLinkConfig.barberOrder)
    const enrichedServices = business.services.map((s) => ({
      ...s,
      imageUrl: bookingLinkConfig.serviceImages[s.id] || null,
    }))

    const enrichedBusiness = {
      ...business,
      barbers: sortedBarbers,
      services: enrichedServices,
      bookingLinkConfig,
      page: business.page
        ? {
            ...business.page,
            ...extractMotionConfigFromPage(business.page),
          }
        : null,
    }

    return NextResponse.json(enrichedBusiness)
  } catch (error) {
    console.error('Error fetching webpage config:', error)
    return NextResponse.json({ error: 'Error al obtener configuración de la página' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  const session = await getSession()
  if (!session || !session.businessId || (session.role !== 'OWNER' && session.role !== 'SUPER_ADMIN')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const blocked = await businessWriteBlockResponse(session.businessId)
  if (blocked) return blocked

  try {
    const body = await request.json()
    const { name, slug, phone, address, mapsUrl, description, email, logo, page, bookingLinkConfig } = body

    let normalizedSlug: string | undefined = undefined
    if (slug !== undefined) {
      normalizedSlug = String(slug)
        .toLowerCase()
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')

      if (!normalizedSlug || normalizedSlug.length < 3) {
        return NextResponse.json(
          { error: 'El slug del enlace debe tener al menos 3 caracteres alfanuméricos.' },
          { status: 400 }
        )
      }

      const conflicting = await prisma.business.findFirst({
        where: {
          slug: { equals: normalizedSlug, mode: 'insensitive' },
          id: { not: session.businessId },
        },
        select: { id: true },
      })
      if (conflicting) {
        return NextResponse.json(
          { error: `El enlace "/b/${normalizedSlug}" ya está ocupado por otra barbería. Elige otro slug.` },
          { status: 409 }
        )
      }
    }

    // Update Business fields if provided
    const hasBusinessUpdates =
      name !== undefined ||
      normalizedSlug !== undefined ||
      phone !== undefined ||
      address !== undefined ||
      mapsUrl !== undefined ||
      description !== undefined ||
      email !== undefined ||
      logo !== undefined

    if (hasBusinessUpdates) {
      await prisma.business.update({
        where: { id: session.businessId },
        data: {
          ...(name ? { name: String(name).trim() } : {}),
          ...(normalizedSlug ? { slug: normalizedSlug } : {}),
          ...(phone !== undefined ? { phone: phone ? String(phone).trim() : null } : {}),
          ...(address !== undefined ? { address: address ? String(address).trim() : null } : {}),
          ...(mapsUrl !== undefined ? { mapsUrl: mapsUrl ? String(mapsUrl).trim() : null } : {}),
          ...(description !== undefined ? { description: description ? String(description).trim() : null } : {}),
          ...(email !== undefined ? { email: email ? String(email).trim().toLowerCase() : null } : {}),
          ...(logo !== undefined ? { logo: logo ? String(logo).trim() : null } : {}),
        }
      })
    }

    // Update Page Configuration (or embedded bookingLinkConfig)
    if (page || bookingLinkConfig) {
      const pageObj = page || {}
      // Helper to get string or null
      const strOrNull = (v: any) => (v !== undefined ? (v ? String(v) : null) : undefined)

      // Sanitize gallery and testimonials as proper JSON arrays
      const galleryVal = pageObj.gallery !== undefined
        ? (Array.isArray(pageObj.gallery)
            ? pageObj.gallery
                .map((raw: unknown, idx: number) => sanitizeGalleryItem(raw, idx))
                .filter(Boolean)
            : [])
        : undefined
      const testimonialsVal = pageObj.testimonials !== undefined
        ? (Array.isArray(pageObj.testimonials) ? pageObj.testimonials : [])
        : undefined

      // Build the update data — only include fields that are defined
      const updateData: Record<string, any> = {}

      if (pageObj.theme !== undefined)         updateData.theme = String(pageObj.theme)
      if (pageObj.primaryColor !== undefined)  updateData.primaryColor = String(pageObj.primaryColor)
      if (pageObj.secondaryColor !== undefined) updateData.secondaryColor = String(pageObj.secondaryColor)
      if (pageObj.accentColor !== undefined)   updateData.accentColor = String(pageObj.accentColor)
      if (pageObj.fontFamily !== undefined)    updateData.fontFamily = String(pageObj.fontFamily)

      if (pageObj.whatsapp !== undefined)      updateData.whatsapp = strOrNull(pageObj.whatsapp)
      if (pageObj.showWhatsapp !== undefined)  updateData.showWhatsapp = Boolean(pageObj.showWhatsapp)
      if (pageObj.instagram !== undefined)     updateData.instagram = strOrNull(pageObj.instagram)
      if (pageObj.showInstagram !== undefined) updateData.showInstagram = Boolean(pageObj.showInstagram)
      if (pageObj.facebook !== undefined)      updateData.facebook = strOrNull(pageObj.facebook)
      if (pageObj.showFacebook !== undefined)  updateData.showFacebook = Boolean(pageObj.showFacebook)
      if (pageObj.tiktok !== undefined)        updateData.tiktok = strOrNull(pageObj.tiktok)
      if (pageObj.showTiktok !== undefined)    updateData.showTiktok = Boolean(pageObj.showTiktok)
      if (pageObj.youtube !== undefined)       updateData.youtube = strOrNull(pageObj.youtube)
      if (pageObj.showYoutube !== undefined)   updateData.showYoutube = Boolean(pageObj.showYoutube)
      if (pageObj.twitter !== undefined)       updateData.twitter = strOrNull(pageObj.twitter)
      if (pageObj.showTwitter !== undefined)   updateData.showTwitter = Boolean(pageObj.showTwitter)

      if (pageObj.showPrices !== undefined)    updateData.showPrices = Boolean(pageObj.showPrices)
      if (pageObj.showTeam !== undefined)      updateData.showTeam = Boolean(pageObj.showTeam)
      if (pageObj.showServices !== undefined)  updateData.showServices = Boolean(pageObj.showServices)
      if (pageObj.requireBarber !== undefined) updateData.requireBarber = Boolean(pageObj.requireBarber)

      if (pageObj.coverTitle !== undefined)    updateData.coverTitle = strOrNull(pageObj.coverTitle)
      if (pageObj.coverSubtitle !== undefined) updateData.coverSubtitle = strOrNull(pageObj.coverSubtitle)
      if (pageObj.bannerUrl !== undefined)     updateData.bannerUrl = strOrNull(pageObj.bannerUrl)
      if (pageObj.slogan !== undefined)        updateData.slogan = strOrNull(pageObj.slogan)

      const existingPageRecord = await prisma.businessPage.findUnique({
        where: { businessId: session.businessId },
        select: { id: true, businessHours: true }
      })

      if (
        bookingLinkConfig ||
        pageObj.businessHours !== undefined ||
        pageObj.scheduleJson !== undefined ||
        pageObj.motionStyle !== undefined ||
        pageObj.enableScrollSequence !== undefined ||
        pageObj.sequencePattern !== undefined ||
        pageObj.sequenceFrameCount !== undefined ||
        pageObj.showPhone !== undefined ||
        pageObj.showEmail !== undefined ||
        pageObj.defaultColorMode !== undefined
      ) {
        const rawScheduleInput = pageObj.scheduleJson || pageObj.businessHours || existingPageRecord?.businessHours
        const baseSchedule = parseSchedule(rawScheduleInput)
        const withMotion = embedMotionConfigInSchedule(baseSchedule, {
          motionStyle: pageObj.motionStyle,
          enableScrollSequence: pageObj.enableScrollSequence,
          sequencePattern: pageObj.sequencePattern,
          sequenceFrameCount: pageObj.sequenceFrameCount,
          showPhone: pageObj.showPhone !== undefined ? Boolean(pageObj.showPhone) : true,
          showEmail: pageObj.showEmail !== undefined ? Boolean(pageObj.showEmail) : true,
          defaultColorMode: pageObj.defaultColorMode === 'light' ? 'light' : 'dark',
        })
        const prevBookingCfg = extractBookingLinkConfig({ businessHours: existingPageRecord?.businessHours })
        const withBookingCfg = embedBookingLinkConfigInSchedule(withMotion, {
          ...prevBookingCfg,
          ...(bookingLinkConfig || {}),
        })
        updateData.businessHours = JSON.stringify(withBookingCfg)
      }

      // Json fields: pass array directly (never null, default to [])
      if (galleryVal !== undefined)         updateData.gallery = galleryVal
      if (testimonialsVal !== undefined)    updateData.testimonials = testimonialsVal

      if (existingPageRecord) {
        // UPDATE existing record
        await prisma.businessPage.update({
          where: { businessId: session.businessId },
          data: updateData,
        })
      } else {
        // CREATE new record — exclude null values so DB defaults apply
        const createData: Record<string, any> = { businessId: session.businessId }
        for (const [k, v] of Object.entries(updateData)) {
          if (v !== null) createData[k] = v
        }
        await prisma.businessPage.create({ data: createData as any })
      }
    }

    const finalResult = await prisma.business.findUnique({
      where: { id: session.businessId },
      include: {
        page: true,
        barbers: { where: { status: 'ACTIVE' } },
        services: { where: { isActive: true }, orderBy: { category: 'asc' } }
      }
    })

    const finalBookingCfg = finalResult ? extractBookingLinkConfig(finalResult.page, finalResult) : null
    const enrichedFinal = finalResult
      ? {
          ...finalResult,
          barbers: finalBookingCfg
            ? sortBarbersByOrder(finalResult.barbers, finalBookingCfg.barberOrder)
            : finalResult.barbers,
          services: finalBookingCfg
            ? finalResult.services.map((s) => ({
                ...s,
                imageUrl: finalBookingCfg.serviceImages[s.id] || null,
              }))
            : finalResult.services,
          bookingLinkConfig: finalBookingCfg,
          page: finalResult.page
            ? {
                ...finalResult.page,
                ...extractMotionConfigFromPage(finalResult.page),
              }
            : null,
        }
      : null

    return NextResponse.json(enrichedFinal)
  } catch (error) {
    console.error('[webpage PATCH] Error:', error instanceof Error ? error.message : String(error))
    console.error('[webpage PATCH] Stack:', error instanceof Error ? error.stack : '')
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'Error al actualizar la configuración'
    }, { status: 500 })
  }
}
