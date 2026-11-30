# Estudio de Viabilidad Técnica: WhatsApp Flows en BarberOS (SaaS Multitenant)

Este documento evalúa la viabilidad técnica, operativa y de seguridad de implementar **WhatsApp Flows** (formularios nativos multipantalla dentro de WhatsApp) sobre la arquitectura actual de BarberOS, sin incorporar servicios externos de pago ni alterar las integraciones operativas actuales.

---

## 1. Resumen Ejecutivo

**Veredicto:** **Viable técnicamente en arquitectura Next.js + Meta Cloud API v22.0, pero sujeto a configuraciones adicionales de criptografía asimétrica por número y verificación comercial en Meta antes de operar en producción abierta.**

Con los **Botones de Respuesta (`interactive.button`)** y **Listas Interactivas Paginadas (`interactive.list`)** ya implementados en BarberOS:
- Funciona **de inmediato** tanto en números de prueba (`+1 555...`) como en cualquier WABA conectada sin requerir llaves RSA adicionales ni aprobación de Flows.
- Soporta selección múltiple de servicios, cambio de barbero, fechas personalizadas, paginación de horarios y navegación hacia atrás sin perder el estado.

**WhatsApp Flows** representa una evolución opcional de interfaz (formulario modal nativo tipo app dentro del chat) ideal como **Fase 2**, una vez cumplidos los prerrequisitos documentados a continuación.

---

## 2. Evaluación de Compatibilidad Punto por Punto

### 2.1. Aplicación actual de Meta (`App ID: 1798187644961786` · Graph API `v22.0`)
- **Estado:** Compatible.
- La app ya opera sobre Graph API `v22.0` y solicita los alcances necesarios (`whatsapp_business_management` y `whatsapp_business_messaging`).
- **Configuración adicional requerida:** Habilitar el producto/capacidad de Flows y registrar la URL del *Flow Data Endpoint* (`https://sas-barbery.vercel.app/api/whatsapp/flows`) y el evento de webhook `flows` (monitoreo de salud y depreciación de versiones).

### 2.2. Número de prueba actual (`+1 555 160 8842`)
- **Estado:** Parcialmente compatible (únicamente en modo `DRAFT`).
- Meta permite enviar un Flow desde un número de prueba `+1 555...` **solo en estado `DRAFT`** (`mode: "draft"`) y exclusivamente hacia los números autorizados en la lista sandbox de Meta for Developers.
- En modo `DRAFT`, WhatsApp muestra una franja de advertencia en la parte superior del formulario indicando que es una vista previa de desarrollo.
- **Limitación clave:** Meta **no permite publicar (`POST /{FLOW_ID}/publish`)** un Flow dinámico para clientes reales desde un número de prueba gratuito `+1 555` ni desde un portafolio comercial no verificado.

### 2.3. Arquitectura Multitenant de BarberOS
- **Estado:** Compatible mediante enrutamiento por `flow_token` firmado.
- Cuando WhatsApp invoca el endpoint `data_exchange` de un Flow, Meta **no envía el `businessId` en cabeceras planas**, sino un payload cifrado que contiene `flow_token`.
- **Diseño requerido para aislamiento estricto:**
  1. Al disparar el mensaje que abre el Flow, BarberOS debe generar un `flow_token` firmado con HMAC-SHA256 que codifique `{ businessId, branchId, customerPhone, appointmentId?, exp }`.
  2. Para saber con qué llave privada RSA descifrar la petición entrante sin romper el aislamiento multitenant, el endpoint puede recibir el identificador de integración en la ruta dinámica: `/api/whatsapp/flows/[integrationId]`.

### 2.4. Cuentas WABA Independientes por Barbería
- **Estado:** Compatible replicando el patrón de `MetaTemplateManager`.
- En Meta, los **Flows pertenecen a cada WABA individual** (no son globales de la App para todas las WABA de terceros).
- Al igual que BarberOS aprovisiona las 4 plantillas `UTILITY` por cada `metaWabaId`, un gestor `MetaFlowManager` deberá:
  1. Generar un par de llaves **RSA-2048** por número conectado (almacenando la llave privada cifrada con `AES-256-GCM` en `WhatsAppIntegration` igual que `metaAccessToken`).
  2. Subir la llave pública al número del negocio: `POST /v22.0/{phone_number_id}/whatsapp_business_encryption`.
  3. Crear el Flow en la WABA del negocio: `POST /v22.0/{waba_id}/flows` y subir el `Flow JSON` (`v6.0`+) con `endpoint_uri` apuntando a `/api/whatsapp/flows/{integrationId}`.

### 2.5. Motor de Disponibilidad y Reservas Existente
- **Estado:** 100% compatible y reutilizable sin duplicar lógica.
- El endpoint de `data_exchange` puede invocar directamente:
  - **Acción `INIT`:** Consulta `prisma.service` y `prisma.barber` activos del `businessId` para poblar `CheckboxGroup` (múltiples servicios) y `Dropdown` (barberos).
  - **Acción `data_exchange` (Pantalla Servicios/Barbero -> Fecha/Hora):** Invoca `getNextDates` y `WhatsAppAvailabilityHelper.getAvailableSlots({ customDurationMinutes })` en tiempo real (< 400 ms en Neon Postgres).
  - **Acción final (`complete` / webhook `nfm_reply`):** Invoca `createCentralizedBooking` o `rescheduleCentralizedBooking`, respetando bloqueos transaccionales PostgreSQL (`pg_advisory_xact_lock`).

### 2.6. Página Web Pública de Reservas (`/b/[slug]`)
- **Estado:** Complementaria y necesaria para anticipos con comprobante.
- WhatsApp Flows (sin pasarelas de pago externas de terceros) permite completar toda la selección de cita, pero cuando una barbería exige **anticipo con carga de comprobante** (`depositEnabled = true`), el enlace seguro `/b/[slug]?reserva={codigo}` sigue siendo el canal ideal para subir la imagen del comprobante o consultar el estado financiero. Ambos canales comparten la misma tabla `Appointment`.

### 2.7. Requisitos de Seguridad, Criptografía y Publicación de Meta
Para activar WhatsApp Flows en producción, Meta exige obligatoriamente:
1. **Cifrado de extremo a extremo del Endpoint (`WhatsApp Business Encryption`):**
   - Llave asimétrica **RSA de 2048 bits** (`RSA-OAEP` con hash `SHA-256`) para descifrar la clave AES efímera enviada por Meta en `encrypted_aes_key`.
   - Descifrado simétrico **AES-128-GCM** de `encrypted_flow_data` usando `initial_vector`.
   - Cifrado de la respuesta JSON invirtiendo los bits del vector de inicialización (`~iv` XOR `0xFF`) con AES-128-GCM.
   - Firma de cabecera `X-Hub-Signature-256` validada con `META_APP_SECRET`.
2. **Health Check obligatorio (`action: "ping"`):**
   - Meta realiza pruebas periódicas enviando `{ "version": "3.0", "action": "ping" }` cifrado; el servidor debe responder `{ "data": { "status": "active" } }` cifrado en menos de **3 segundos** con HTTP `200`.
3. **Verificación del Negocio en Meta (`Business Verification`) y App en modo `Live`:**
   - Para publicar un Flow (`PUBLISHED`) y enviarlo a clientes fuera de los 5 teléfonos sandbox, el Portafolio Comercial de Meta debe estar **Verificado** y el número telefónico debe ser un número real verificado (no el `+1 555` de prueba).

---

## 3. Configuraciones Previas Requeridas Antes de Implementar Flows

Antes de habilitar WhatsApp Flows en el código productivo de BarberOS, se requiere:

1. **Token Permanente de Usuario del Sistema (`System User Token`)** en Meta Business Suite (para evitar vencimientos cada 24h como ocurre con el token temporal de *API Setup*).
2. **Verificación Comercial del Portafolio de Meta** y paso de la App de Meta a modo **Publicado (`Live`)**.
3. **Migración de esquema Prisma** agregando en `WhatsAppIntegration`:
   - `metaFlowId String?`
   - `metaFlowStatus String?` (`DRAFT` | `PUBLISHED` | `DEPRECATED`)
   - `metaFlowPrivateKey String? @db.Text` (cifrada con `lib/crypto.ts`)
   - `metaFlowPublicKeyUploaded Boolean @default(false)`
4. **Autorización de despliegue del endpoint criptográfico** `/api/whatsapp/flows/[integrationId]/route.ts` usando el módulo nativo `node:crypto` de Node.js (cero dependencias externas de pago).

Mientras estos requisitos administrativos de Meta se completan, el motor de **Botones de Respuesta y Listas Interactivas Nativas** ya desplegado cubre el **100% del ciclo de reservas, múltiples servicios, paginación, fechas personalizadas, reprogramaciones y cancelaciones** de manera nativa y sin fricción.
