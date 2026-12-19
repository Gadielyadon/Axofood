'use strict';
// Reglas compartidas
module.exports = {
    MIN_PASSWORD: 6,
    ROLES: ['administrador', 'mesero', 'cajero', 'cocinero'],
    MODOS: ['salon', 'mostrador'],
    // Roles que se ofrecen al crear usuarios según cómo trabaja el local
    ROLES_POR_MODO: {
        salon: ['administrador', 'mesero', 'cocinero'],
        mostrador: ['administrador', 'cajero', 'cocinero'],
    },
};
