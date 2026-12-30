COCO RICCO V2 — CARTA + CORRI
==============================
Este ZIP contiene únicamente los archivos de actualización que corresponden a cada repositorio, sin node_modules, sin claves ni sesiones.
No subas el ZIP entero como un archivo ni mezcles las dos carpetas. Extrae y conserva las rutas internas.

PREVISUALIZACIÓN PRIVADA (no usa WhatsApp ni datos reales)
https://coco-ricco-prueba-v2.fastpineapple65.chatgpt.site
Contraseña exclusiva de la demostración: demo2026.
- Acceso Admin: abre/cierra el local, configura horarios, edita precios y stock, agrega productos y categorías.
- Simular WhatsApp: prueba como cliente, dueño y repartidor; los datos se guardan en el navegador de prueba.
- Cliente: hola > quiero fresas con crema > prefiero una de 5 onzas > sin > no > dirección > Yape > SI. El pedido queda a la espera de cotización.
- En Admin registra la tarifa de envío y luego el cliente responde SI. En el simulador, pulsa Simular Yape. Aprueba/rechaza desde Admin o usa /aprobar ID, /rechazar ID como dueño.
- Para probar stock: escribe "quiero 5 paletas de Oreo". Hay 3 en la demo. Puedes cambiar stock y precios con /stock ID CANTIDAD o /precio ID IMPORTE.
- El botón Simular WhatsApp permite reiniciar todos los datos de demostración.
- Cierre manual indefinido muestra pedidos pausados. Para ver cuenta regresiva usa horario automático con una próxima franja futura.

INSTALACIÓN REAL — NO ACTUALICES LOS DOS REPOSITORIOS HASTA PREPARAR LA BASE DE DATOS
1. Haz copia de tus repositorios actuales y revisa https://carta-cocoricco.vercel.app/api/catalog.
   Si la respuesta contiene "catalog" con productos, guarda ese JSON privado como copia de seguridad antes de cambiar la API.
   La nueva instalación permite importar ese catálogo con IMPORT_CATALOG_URL (URL de la API antigua, mientras siga accesible) solamente en la primera inicialización.
   Si el catálogo anterior devuelve null, se utiliza el listado original recuperado del ZIP. No se inventan cantidades de stock.
   El sistema NO importa automáticamente pedidos históricos, clientes ni inventario del Google Sheets anterior. Conservarlos aparte.
2. Prepara una base PostgreSQL persistente (privada, con conexión TLS si el proveedor lo requiere).
   Recomendación: proveedor con persistencia, no una base temporal que expire. Obtén DATABASE_URL.
   Las tablas se crean automáticamente al arrancar el bot.
3. BOT: copia los archivos dentro de 02_BOT_RENDER a la raíz del repositorio wasacocoricco. Conserva las subcarpetas lib, public y test.
   En Render, configura:
      DATABASE_URL = conexión privada de PostgreSQL
      ADMIN_PASSWORD = tu contraseña administrativa
      SESSION_SECRET = secreto aleatorio largo, mínimo 32 caracteres
      AUTH_ENCRYPTION_KEY = otro secreto aleatorio largo, mínimo 32 caracteres; no lo cambies luego sin volver a vincular
      GROQ_API_KEY = tu clave de Groq existente (opcional)
      GROQ_MODEL = openai/gpt-oss-120b (opcional)
      GROQ_VISION_MODEL = modelo visual compatible con tu cuenta Groq (opcional; deja vacío si no dispones de uno)
      IMPORT_CATALOG_URL = URL del catálogo anterior, solo si deseas importar al inicializar por primera vez.
   Build Command: GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_0=ssh://git@github.com/ npm ci
   Start Command: npm start
   Health Check Path: /health
   Borra IMPORT_CATALOG_URL después de la primera inicialización exitosa.
   No publiques credenciales, nunca las subas al repositorio. No uses el PIN del demo en producción.
   En el enlace del bot en Render, entra con la contraseña administrativa y escanea el QR de tu cuenta oficial +51 938 955 940.
   La sesión se guarda cifrada en PostgreSQL. Puede requerir reescaneo si WhatsApp cierra el vínculo. Baileys es un cliente no oficial.
4. CARTA: copia los archivos dentro de 01_CARTA_VERCEL a la raíz del repositorio carta_cocoricco (sobrescribe los que existan).
   En Vercel configura BOT_API_URL = https://wasacocoricco.onrender.com (o el URL de tu nuevo Render).
   El catálogo ahora se guarda en PostgreSQL mediante el bot, no en GitHub. Los antiguos GITHUB_CATALOG_* ya no son usados por esta versión.
   NO configures VITE_DEMO=1 en producción. El sitio de prueba es separado y no llama a Render.
   Redeploy tras configurar las variables. La nueva carta queda cerrada si el servicio no responde.
5. En la carta entra a Acceso administrativo.
   - Ingresa stock real de cada producto (las cantidades nuevas están sin definir).
   - Ajusta complementos permitidos, límites por producto y precios.
   - Configura días y horas (zona Perú), WhatsApp del propietario, repartidor y luego abre el local.
   - Si el repartidor todavía no está definido, el propietario deberá registrar la cotización manualmente. No se enviarán mensajes a números anteriores.
6. PRUEBA CON DOS DISPOSITIVOS ANTES DE VENDER. Valida el QR, /admin en el chat contigo mismo, sincronización en web, un pedido pequeño, captura, revisión, confirmación y cotización de un repartidor que haya aceptado prestar el servicio.
   El número de pago queda en 938 955 940; verifica que Yape/Plin correspondan efectivamente al negocio.

OPERACIÓN
- Inventario: stock total y cantidad reservada; la disponibilidad se calcula de forma transaccional.
- Las reservas vencen después de 30 min salvo comprobantes en revisión. Solo se procesa automáticamente la evidencia con todos los datos coincidentes, antes del vencimiento.
- Pedido web: el servidor vuelve a validar productos, disponibilidad y precio y genera código. El cliente debe enviar el mensaje preparado por WhatsApp. Si no, la reserva expira.
- Pedido por chat: flujo guiado con memoria persistente. Groq ayuda a identificar productos, pero stock, pagos y tarifas los decide el código.
- La tarifa del reparto se cotiza antes de confirmar. El producto y el envío se muestran por separado.
- Yape: la captura se reenvía al dueño y, al enviarse correctamente, se acepta automáticamente si importe, titular completo, últimos dígitos, fecha y número de operación coinciden y no hay duplicados. El OCR NO verifica el abono real ni autentica la imagen. El dueño puede desactivar la automatización con /ocrauto no; /ocrauto si la activa. Las discrepancias se revisan manualmente. El cliente recibe la aprobación y un aviso separado cuando se envía efectivamente al repartidor.
- Pausar IA para un cliente desde el panel o comando; reanudar cuando corresponda.
- Estados definidos: pendiente de WhatsApp, cotización, aceptación de tarifa, pago, revisión, confirmado, preparación, camino, entregado, vencido/cancelado.
- Comandos exactos del dueño: /admin, /stock, /stock ID CANTIDAD, /precio ID IMPORTE, /abrir, /cerrar, /auto, /pedidos, /tarifa ID MONTO, /aprobar ID, /rechazar ID, /repartidor NUMERO, /horario DIA HH:MM HH:MM (0=domingo), /pausar NUMERO, /reanudar NUMERO, /reporte.
- Repartidor: recibe solamente el pedido confirmado y no necesita enviar comandos. Las consultas quedan en atención manual, desde el WhatsApp del local. El administrador puede revisar la recepción y actualizar el estado en el panel. No se envían copias automáticas del pedido al dueño.
- Reporte de entregas e importe de productos a las 22:00 (hora de Perú) cuando el servicio está operativo.
- Usa cron-job.org para monitorizar /health. Render gratuito puede dormir/reiniciar; el almacenamiento persistente conserva los datos, pero NO garantiza disponibilidad 24/7.
- Gestión de comprobantes y datos personales: base de datos privada, acceso solo administrativo. Realiza copias, elimina registros cuando ya no sean necesarios y rota el antiguo webhook de Google si ya no se usa.
- Respeta las condiciones de WhatsApp y no envíes mensajes masivos. Para producción con mayores garantías considera la plataforma oficial.

VERIFICACIÓN
- Carta: TypeScript y build Vite de producción y demo: aprobados.
- 2 pruebas del proxy Vercel: aprobadas.
- 7 pruebas del motor de pedidos: aprobadas (stock, conversación, aprobación, precio, horarios, vencimiento, productos nuevos).
- Dependencias del bot instaladas y exportaciones de Baileys/PostgreSQL comprobadas.
- Previsualización publicada con datos simulados.
- Sin conexión a una base PostgreSQL de producción ni vinculación a WhatsApp real en esta entrega. La prueba de extremo a extremo (incluyendo chat propio, imágenes reales, reinicios y reparto) se hace después de configurar tus servicios.
- Pendiente: extras de pago por opción individual, transacciones de Yape automáticas (no autorizadas ni conectadas), importación de ventas de la hoja anterior, y validación de funcionamiento real de la biblioteca WhatsApp con tu dispositivo. Los complementos configurados se incluyen hasta el límite definido.
