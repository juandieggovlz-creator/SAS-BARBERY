'use client'

import React from 'react'
import Link from 'next/link'
import LegalLayout from '@/components/legal/LegalLayout'
import { getLegalDocBySlug } from '@/lib/legal-documents'
import { LEGAL_CONFIG } from '@/lib/legal-config'
import {
  Trash2,
  UserX,
  MessageSquare,
  Unplug,
  Mail,
  Phone,
  ShieldCheck,
  Clock,
  Scale,
  GitCompare,
  AlertCircle,
  CheckCircle2,
  FileText,
  ExternalLink,
} from 'lucide-react'

export default function EliminacionDeDatosPage() {
  const meta = getLegalDocBySlug('eliminacion-de-datos')
  const officialEmail = LEGAL_CONFIG.operator.habeasDataEmail
  const whatsappNumber = LEGAL_CONFIG.operator.supportWhatsApp
  const whatsappDigits = whatsappNumber.replace(/\D/g, '')

  const mailtoPersonal = `mailto:${officialEmail}?subject=${encodeURIComponent(
    'Solicitud de Eliminación de Datos Personales — BarberOS'
  )}`
  const mailtoAccount = `mailto:${officialEmail}?subject=${encodeURIComponent(
    'Solicitud de Eliminación de Cuenta — BarberOS'
  )}`
  const mailtoMeta = `mailto:${officialEmail}?subject=${encodeURIComponent(
    'Eliminación de Datos de Meta / WhatsApp Business — BarberOS'
  )}`

  return (
    <LegalLayout currentSlug="eliminacion-de-datos" docMeta={meta}>
      {/* Aviso de cumplimiento Meta Developers y Ley 1581 de 2012 */}
      <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-300 flex items-start gap-3">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <p className="leading-relaxed">
          <strong>Instrucciones oficiales de eliminación de datos (Meta Developers &amp; Habeas Data):</strong> Esta página describe de forma clara y verificable cómo cualquier cliente, barbero o propietario de negocio puede desconectar WhatsApp Business, solicitar el cierre de su cuenta en <strong>BarberOS</strong> o ejercer su derecho de supresión de datos personales conforme a la <strong>Ley Estatutaria 1581 de 2012</strong> de Colombia y las políticas de plataforma de <strong>Meta Platforms, Inc.</strong>
        </p>
      </div>

      <div className="space-y-8">
        {/* Sección 1: Diferencia entre desconectar integración, eliminar cuenta y eliminar datos personales */}
        <section className="space-y-4 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <GitCompare className="w-5 h-5 text-amber-500 shrink-0" />
            <h2>1. Diferencia entre Desconectar una Integración, Eliminar una Cuenta y Eliminar Datos Personales</h2>
          </div>
          <p>
            Antes de enviar una solicitud, revisa cuál de las siguientes acciones corresponde a lo que necesitas, ya que cada una tiene un alcance distinto dentro de BarberOS:
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1 text-xs">
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-2 shadow-xs">
              <div className="flex items-center gap-2 font-bold text-zinc-950 dark:text-white">
                <Unplug className="w-4 h-4 text-blue-500 shrink-0" />
                <span>Desconectar una integración</span>
              </div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Desvincula el canal de <strong>WhatsApp Business / Meta Cloud API</strong> de tu barbería. Detiene el bot conversacional y las notificaciones automáticas, pero <strong>mantiene activa</strong> tu cuenta de BarberOS, tu página pública y tu historial operativo.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-2 shadow-xs">
              <div className="flex items-center gap-2 font-bold text-zinc-950 dark:text-white">
                <UserX className="w-4 h-4 text-amber-500 shrink-0" />
                <span>Eliminar una cuenta de BarberOS</span>
              </div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Cierra de forma definitiva el acceso de un propietario, administrador de sede o barbero, revoca sesiones activas, desactiva la página pública del negocio (si aplica) y desconecta integraciones asociadas.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-2 shadow-xs">
              <div className="flex items-center gap-2 font-bold text-zinc-950 dark:text-white">
                <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                <span>Eliminar datos personales</span>
              </div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Suprime o anonimiza los datos personales identificables del titular (nombre, teléfono, correo, conversaciones de WhatsApp o notas) en la base de datos de BarberOS, salvo los registros que deban conservarse por deber legal.
              </p>
            </div>
          </div>
        </section>

        {/* Sección 2: Cómo solicitar la eliminación de datos personales */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <Trash2 className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>2. Cómo Solicitar la Eliminación de Datos Personales</h2>
          </div>
          <p>
            Cualquier persona natural —sea cliente final que agendó una cita en una barbería usuaria de BarberOS, barbero o titular de cuenta— puede solicitar la supresión de sus datos personales o la revocación de su consentimiento siguiendo estos pasos:
          </p>
          <ol className="list-decimal pl-5 space-y-2 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              Envía un correo electrónico a{' '}
              <a href={mailtoPersonal} className="text-amber-600 dark:text-amber-400 font-bold hover:underline">
                {officialEmail}
              </a>{' '}
              con el asunto <strong className="text-zinc-900 dark:text-zinc-200">«Solicitud de Eliminación de Datos Personales — BarberOS»</strong>.
            </li>
            <li>
              Incluye en el mensaje:
              <ul className="list-disc pl-5 mt-1.5 space-y-1">
                <li>Tu <strong className="text-zinc-900 dark:text-zinc-200">nombre completo</strong>.</li>
                <li>El <strong className="text-zinc-900 dark:text-zinc-200">número de teléfono móvil (WhatsApp)</strong> y/o <strong className="text-zinc-900 dark:text-zinc-200">correo electrónico</strong> con el que fueron registrados tus datos.</li>
                <li>El <strong className="text-zinc-900 dark:text-zinc-200">nombre de la barbería</strong> donde agendaste citas (si eres cliente final) o tu rol en la plataforma.</li>
                <li>La indicación expresa de los datos que deseas suprimir o si deseas revocar únicamente el consentimiento para recibir notificaciones por WhatsApp.</li>
              </ul>
            </li>
            <li>
              Recibirás acuse de recibo y, una vez verificada tu identidad, procederemos a la supresión o anonimización segura de tus datos conforme a los plazos legales indicados en la Sección 7.
            </li>
          </ol>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-1">
            <strong>Aclaración sobre roles:</strong> Cuando agendas una cita en una barbería específica, dicha barbería actúa como Responsable directo de la relación comercial con sus clientes y BarberOS actúa como Encargado tecnológico del almacenamiento. Cuando recibamos tu solicitud como cliente final, la gestionaremos en coordinación con la barbería correspondiente para asegurar la supresión efectiva en la plataforma.
          </p>
        </section>

        {/* Sección 3: Cómo solicitar la eliminación de una cuenta de BarberOS */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <UserX className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>3. Cómo Solicitar la Eliminación de una Cuenta de BarberOS</h2>
          </div>
          <p>
            Si eres propietario de una barbería, administrador de sede o barbero registrado y deseas cerrar definitivamente tu cuenta en BarberOS:
          </p>
          <ol className="list-decimal pl-5 space-y-2 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              Si administras una barbería, te recomendamos primero descargar o respaldar la información comercial o contable que necesites conservar y desconectar tu integración de WhatsApp Business (ver Sección 5).
            </li>
            <li>
              Envía un correo electrónico <strong className="text-zinc-900 dark:text-zinc-200">desde la dirección de correo registrada en tu cuenta</strong> a{' '}
              <a href={mailtoAccount} className="text-amber-600 dark:text-amber-400 font-bold hover:underline">
                {officialEmail}
              </a>{' '}
              con el asunto <strong className="text-zinc-900 dark:text-zinc-200">«Solicitud de Eliminación de Cuenta — BarberOS»</strong>.
            </li>
            <li>
              Indica el <strong className="text-zinc-900 dark:text-zinc-200">nombre de tu barbería o sede</strong>, tu nombre completo, el correo de acceso y la confirmación expresa de que solicitas la eliminación definitiva de la cuenta.
            </li>
          </ol>
          <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 text-xs space-y-1.5">
            <p className="font-bold text-zinc-950 dark:text-white">¿Qué ocurre cuando se ejecuta la eliminación de la cuenta?</p>
            <ul className="list-disc pl-5 space-y-1 text-zinc-600 dark:text-zinc-400">
              <li>Se revocan de inmediato las sesiones activas y el acceso con contraseña o Google OAuth.</li>
              <li>Se desactiva la página pública de reservas del establecimiento y los enlaces de gestión asociados.</li>
              <li>Se desconectan y eliminan las credenciales técnicas de integraciones (incluyendo WhatsApp Cloud API / Meta).</li>
              <li>Se suprimen o anonimizan los datos personales del perfil y del negocio que no estén sujetos a retención legal obligatoria.</li>
            </ul>
          </div>
        </section>

        {/* Sección 4: Eliminación de datos obtenidos mediante Meta y WhatsApp Business */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <MessageSquare className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>4. Eliminación de Datos Obtenidos mediante Meta y WhatsApp Business</h2>
          </div>
          <p>
            Para operar el asistente interactivo de reservas y las notificaciones transaccionales a través de la API oficial de <strong>Meta / WhatsApp Business Cloud API</strong>, BarberOS puede procesar temporal o operativamente los siguientes datos:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1">
              <p className="font-bold text-zinc-950 dark:text-white">Datos de clientes en conversaciones de WhatsApp</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Número de teléfono de WhatsApp, nombre de perfil suministrado por Meta, estado del flujo de reserva, historial de mensajes entrantes/salientes y referencias de comprobantes de anticipo enviados por chat.
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1">
              <p className="font-bold text-zinc-950 dark:text-white">Datos de integración de barberías con Meta</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Identificador de cuenta de WhatsApp Business (WABA ID), identificador de número de teléfono (Phone Number ID), número conectado, token de acceso cifrado y estado de sincronización de plantillas oficiales.
              </p>
            </div>
          </div>
          <p className="pt-1">
            Para solicitar la eliminación específica de datos provenientes de Meta o WhatsApp Business:
          </p>
          <ol className="list-decimal pl-5 space-y-1.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              Escribe a{' '}
              <a href={mailtoMeta} className="text-amber-600 dark:text-amber-400 font-bold hover:underline">
                {officialEmail}
              </a>{' '}
              con el asunto <strong className="text-zinc-900 dark:text-zinc-200">«Eliminación de Datos de Meta / WhatsApp Business — BarberOS»</strong>.
            </li>
            <li>
              Si eres cliente final, indica tu <strong className="text-zinc-900 dark:text-zinc-200">número de WhatsApp con código de país</strong> (ej. +57...) y el nombre de la barbería con la que interactuaste. Si eres propietario de negocio, indica tu correo registrado, el nombre de la barbería y el número conectado o WABA ID.
            </li>
            <li>
              Una vez verificada tu identidad, eliminaremos los registros de conversación activa, bitácoras de mensajes de WhatsApp y, en el caso de negocios, las credenciales cifradas y tokens de Meta almacenados en BarberOS.
            </li>
          </ol>
        </section>

        {/* Sección 5: Procedimiento para desconectar WhatsApp Business de BarberOS */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <Unplug className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>5. Procedimiento para Desconectar WhatsApp Business de BarberOS</h2>
          </div>
          <p>
            Si eres propietario de una barbería y deseas desconectar tu cuenta de WhatsApp Business en cualquier momento, puedes hacerlo siguiendo ambos pasos:
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 text-xs">
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <p className="font-bold text-zinc-950 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" /> Paso A — Desde el panel de BarberOS
              </p>
              <ol className="list-decimal pl-4 space-y-1.5 text-zinc-600 dark:text-zinc-400 leading-relaxed">
                <li>Inicia sesión en tu cuenta de propietario en BarberOS.</li>
                <li>Accede al menú lateral <strong>Integraciones</strong> (<code className="px-1 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800">/integrations</code> — <em>Conexión WhatsApp &amp; Meta API</em>).</li>
                <li>Desactiva el interruptor <strong>Módulo Activo</strong> para detener de inmediato el asistente automático y el envío de notificaciones salientes.</li>
                <li>Si adicionalmente deseas que purguemos de forma definitiva el token y las credenciales almacenadas en base de datos, envíanos un correo a <a href={mailtoMeta} className="text-amber-600 dark:text-amber-400 font-semibold hover:underline">{officialEmail}</a>.</li>
              </ol>
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-2">
              <p className="font-bold text-zinc-950 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-blue-500" /> Paso B — Revocar permisos desde Meta
              </p>
              <ol className="list-decimal pl-4 space-y-1.5 text-zinc-600 dark:text-zinc-400 leading-relaxed">
                <li>Ingresa a tu cuenta de <strong>Meta Business Suite / Configuración del negocio</strong> en <code className="px-1 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800">business.facebook.com/settings</code>.</li>
                <li>Ve a la sección de <strong>Cuentas de WhatsApp</strong> o <strong>Integraciones / Apps conectadas</strong> (y en tu perfil de Facebook a <em>Configuración y privacidad → Configuración → Integraciones comerciales</em>).</li>
                <li>Selecciona la aplicación <strong>BarberOS</strong> y revoca los permisos o elimina el token de acceso otorgado.</li>
                <li>A partir de esa revocación, Meta impedirá cualquier nueva llamada de API desde BarberOS hacia tu número de WhatsApp Business.</li>
              </ol>
            </div>
          </div>
        </section>

        {/* Sección 6: Verificación de identidad y canal oficial de contacto */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>6. Canal Oficial de Contacto y Procedimiento de Verificación de Identidad</h2>
          </div>
          <p>
            Para proteger tus datos contra solicitudes fraudulentas, suplantaciones o eliminaciones no autorizadas por terceros, todas las solicitudes pasan por un proceso obligatorio de validación antes de ejecutarse:
          </p>
          <ul className="list-disc pl-5 space-y-2 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Titulares de cuentas (Propietarios, Administradores y Barberos):</strong> La solicitud debe enviarse desde el correo electrónico registrado en BarberOS. En caso de no tener acceso a dicho correo, se solicitará verificación complementaria mediante el teléfono registrado o validación de identidad documental.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Clientes finales y usuarios de WhatsApp:</strong> Se verificará la coincidencia del número de teléfono móvil registrado en el sistema y, cuando sea necesario para evitar suplantación, se podrá solicitar una confirmación breve desde el mismo número de WhatsApp o indicar un código de reserva previo.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Representantes o apoderados:</strong> Deberán acreditar documentalmente su facultad legal para actuar en nombre del titular de los datos.
            </li>
          </ul>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1">
              <p className="font-bold text-zinc-950 dark:text-white flex items-center gap-1.5">
                <Mail className="w-4 h-4 text-amber-500" /> Canal Oficial Principal (Correo Habeas Data)
              </p>
              <a
                href={mailtoPersonal}
                className="text-amber-600 dark:text-amber-400 font-bold hover:underline block break-all"
              >
                {officialEmail}
              </a>
              <p className="text-zinc-500 dark:text-zinc-400">
                Canal formal recomendado para radicar solicitudes de eliminación con trazabilidad escrita.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-1">
              <p className="font-bold text-zinc-950 dark:text-white flex items-center gap-1.5">
                <Phone className="w-4 h-4 text-emerald-500" /> Canal de Orientación y Soporte (WhatsApp)
              </p>
              <a
                href={`https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
                  'Hola, necesito orientación sobre una solicitud de eliminación de datos en BarberOS.'
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline inline-flex items-center gap-1"
              >
                <span>{whatsappNumber}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <p className="text-zinc-500 dark:text-zinc-400">
                Atención: Lunes a Sábado, 8:00 a. m. – 7:00 p. m. (hora Colombia).
              </p>
            </div>
          </div>
        </section>

        {/* Sección 7: Plazos reales de atención */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <Clock className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>7. Plazos Reales de Atención de Solicitudes</h2>
          </div>
          <p>
            Los tiempos de atención de BarberOS se ajustan estrictamente a los términos establecidos en los artículos 14 y 15 de la <strong>Ley Estatutaria 1581 de 2012</strong> de la República de Colombia:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1">
              <p className="font-black text-zinc-950 dark:text-white">Validación / Subsanación</p>
              <p className="text-amber-600 dark:text-amber-400 font-bold">Hasta 5 días hábiles</p>
              <p className="text-zinc-500 dark:text-zinc-400">
                Si la solicitud llega incompleta o requiere verificación de identidad adicional, te notificaremos dentro de los cinco (5) días hábiles siguientes a su recepción.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1">
              <p className="font-black text-zinc-950 dark:text-white">Consultas sobre datos</p>
              <p className="text-emerald-600 dark:text-emerald-400 font-bold">Máximo 10 días hábiles</p>
              <p className="text-zinc-500 dark:text-zinc-400">
                Las solicitudes para conocer qué datos personales se encuentran registrados se responden en un plazo máximo de diez (10) días hábiles.
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800 space-y-1">
              <p className="font-black text-zinc-950 dark:text-white">Eliminación y Reclamos</p>
              <p className="text-emerald-600 dark:text-emerald-400 font-bold">Máximo 15 días hábiles</p>
              <p className="text-zinc-500 dark:text-zinc-400">
                Las solicitudes de eliminación de datos, cuentas o información de Meta/WhatsApp se ejecutan y confirman por escrito en un máximo de quince (15) días hábiles desde su recepción completa.
              </p>
            </div>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 pt-1">
            Si por complejidad técnica excepcional no fuere posible atender un reclamo dentro del término inicial, informaremos al solicitante antes del vencimiento explicando los motivos y la nueva fecha de respuesta, la cual nunca superará ocho (8) días hábiles adicionales conforme a la ley.
          </p>
        </section>

        {/* Sección 8: Datos que deben conservarse por obligaciones legales */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <Scale className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>8. Datos que Deben Conservarse por Obligaciones Legales o de Seguridad</h2>
          </div>
          <p>
            Conforme al artículo 9 del Decreto 1377 de 2013 (compilado en el Decreto 1074 de 2015) y normas comerciales vigentes en Colombia, la supresión no procederá respecto de aquellos registros sobre los cuales exista un <strong>deber legal o contractual</strong> de conservación. En particular:
          </p>
          <ul className="list-disc pl-5 space-y-2 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Registros contables, financieros y de pagos:</strong> Comprobantes de pago, anticipos, reembolsos, cierres de caja y movimientos asociados a suscripciones o servicios ya prestados que deban conservarse para cumplimiento tributario, contable o de auditoría comercial. Cuando sea posible, los datos identificables se disocian o anonimizan manteniendo la integridad contable.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Trazabilidad de seguridad y prevención de fraude:</strong> Registros de auditoría técnica, evidencias de aceptación de términos legales y constancias de atención de la propia solicitud de eliminación.
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Requerimientos de autoridad competente:</strong> Información vinculada a procesos judiciales, reclamaciones en curso o requerimientos de autoridades administrativas como la Superintendencia de Industria y Comercio (SIC).
            </li>
            <li>
              <strong className="text-zinc-900 dark:text-zinc-200">Copias de respaldo cifradas (backups):</strong> Los respaldos automáticos de infraestructura (Neon PostgreSQL) permanecen cifrados y con acceso restringido hasta su sobreescritura automática conforme al ciclo técnico de retención de respaldos, sin volver a activarse en el entorno operativo.
            </li>
          </ul>
        </section>

        {/* Sección 9: Documentos legales relacionados */}
        <section className="space-y-3 p-6 rounded-2xl bg-white dark:bg-zinc-900/40 border border-zinc-200/80 dark:border-zinc-800/80 shadow-xs">
          <div className="flex items-center gap-2.5 text-zinc-950 dark:text-white font-bold text-base">
            <FileText className="w-5 h-5 text-emerald-500 shrink-0" />
            <h2>9. Documentos Legales Relacionados</h2>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Para conocer el detalle completo sobre cómo recopilamos, protegemos y tratamos la información en BarberOS, consulta nuestros documentos vigentes:
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1 text-xs">
            <Link
              href="/politica-de-privacidad"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-bold text-zinc-800 dark:text-zinc-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Política de Privacidad</span>
            </Link>
            <Link
              href="/terminos-y-condiciones"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-bold text-zinc-800 dark:text-zinc-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Términos y Condiciones</span>
            </Link>
            <Link
              href="/tratamiento-de-datos"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-bold text-zinc-800 dark:text-zinc-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>Habeas Data &amp; Tratamiento de Datos</span>
            </Link>
          </div>
        </section>
      </div>
    </LegalLayout>
  )
}
