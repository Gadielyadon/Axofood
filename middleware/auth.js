'use strict';
const { HttpError } = require('../lib/http');
const permisos = require('../lib/permisos');

const esApi = (req) =>
    req.xhr ||
    String(req.headers.accept || '').includes('application/json') ||
    req.originalUrl.startsWith('/api/') ||
    !['GET', 'HEAD'].includes(req.method);

// Expone el usuario logueado a las vistas EJS como "user"
function usuarioEnVistas(req, res, next) {
    res.locals.user = req.session?.user || null;
    const s = permisos.de(res.locals.user);
    res.locals.puede = (...claves) => claves.some((k) => s.has(k));   // en las vistas: puede('caja')
    next();
}

function requireAuth(req, res, next) {
    if (req.session?.user) return next();
    if (esApi(req)) return next(new HttpError(401, 'No autenticado'));
    res.redirect('/login');
}

// requireRole('administrador') o requireRole(['mesero', 'administrador'])
function requireRole(...roles) {
    const permitidos = roles.flat();
    return (req, res, next) => {
        const user = req.session?.user;
        if (!user) {
            if (esApi(req)) return next(new HttpError(401, 'No autenticado'));
            return res.redirect('/login');
        }
        if (permitidos.includes(user.rol)) return next();
        next(new HttpError(403, 'No autorizado'));
    };
}

// requirePermiso('caja', 'mesas'): alcanza con una de las secciones (el administrador entra a todas las que estén prendidas)
function requirePermiso(...claves) {
    return (req, res, next) => {
        const user = req.session?.user;
        if (!user) {
            if (esApi(req)) return next(new HttpError(401, 'No autenticado'));
            return res.redirect('/login');
        }
        if (permisos.puede(user, ...claves)) return next();
        next(new HttpError(403, 'No tenés permiso para esta sección'));
    };
}

module.exports = { usuarioEnVistas, requireAuth, requireRole, requirePermiso, esApi };
