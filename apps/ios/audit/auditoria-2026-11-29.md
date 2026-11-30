# Auditoría de la app Robin — 29/11/2026

## Alcance

Revisión del shell nativo iOS, selector de productos, acceso SSO y navegación de alumno y administrador. Los tres productos cargan sus pantallas web en vivo; no se pudo recorrer visualmente cada pantalla de esos portales desde la conexión disponible al iPhone.

## Pasos y estado

1. **Inicio y selector de producto — corregido.** Robin Jr. no aparecía porque la app consultaba `/api/me` de cada producto con la sesión del Portal, que no sirve para autenticar en esos productos. Ahora renueva las sesiones SSO de Robin Jr. y The Robin Plan antes de consultar sus perfiles. La captura muestra los tres productos en el inicio.
2. **Reapertura — corregido.** Al volver a abrir o reactivar la app, vuelve al inicio de selección; ya no salta al último portal. Quité también la tarjeta «Continuar en…» que daba prioridad al último producto. Un estado de carga evita mostrar fugazmente el portal web anterior mientras se recupera la sesión.
3. **Portal, Robin Jr. y The Robin Plan — acceso integrado; pantallas parcialmente verificadas.** Los accesos se muestran según las sesiones que los portales aceptan. También se corrigió el SSO de administrador hacia The Robin Plan. La navegación interna de cada portal depende de su sitio web y requiere revisión visual aparte.
4. **Avisos — revisión de código.** La app reúne los avisos, filtra por producto/estado y registra el dispositivo en los tres servicios. No pude recorrer los estados vacíos, filtros y apertura desde una notificación en pantalla.
5. **Cuenta — revisión de código.** Incluye foto de perfil, permisos de notificación, actualización de sesión, ayuda, privacidad y cierre de sesión. Falta comprobar visualmente la selección de foto y el diálogo de permisos.
6. **Administración y calendario — revisión de código.** Inicio, calendario y cuenta usan navegación nativa. El calendario permite crear, editar y eliminar eventos y activar avisos locales cinco minutos antes. Falta recorrer esos formularios en el teléfono.

## Riesgos pendientes

- Los textos usan fuentes personalizadas con tamaños fijos (`Font.custom(..., size:)`); el escalado con Tamaño del texto de iOS debe probarse y probablemente ajustarse.
- La app es híbrida: algunas barras y accesos son nativos, pero las pantallas de los tres productos son web. Su accesibilidad y coherencia móvil no quedan demostradas por esta captura.
- La captura validada cubre solo el inicio. No afirmo una auditoría visual completa de Avisos, Cuenta, Calendario ni de todas las rutas web.

## Cambios y validación

- Se actualizó `RobinService` para intercambiar y guardar las cookies SSO de cada producto antes de listarlos; si un acceso falla, elimina la cookie anterior de ese producto para no conservar una sesión ajena.
- El inicio limpia la ruta activa al arrancar y al volver al primer plano.
- La pantalla Release compiló, se instaló y se lanzó en el iPhone conectado.

## Evidencia

![Selector de productos con Portal del Alumno, Robin Jr. y The Robin Plan](01-selector.png)
