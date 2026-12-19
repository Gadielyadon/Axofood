'use strict';
const { HttpError } = require('../lib/http');

const esApi = (req) =>
    req.xhr ||
    String(req.headers.accept || '').includes('application/json') ||
    req.originalUrl.startsWith('/api/') ||
    !['GET', 'HEAD'].includes(req.method);

// Expone el usuario logueado a las vistas EJS como "user"
function usuarioEnVistas(req, res, next) {
    res.locals.user = req.session?.user || null;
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

module.exports = { usuarioEnVistas, requireAuth, requireRole, esApi };
