const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticate } = require('../middlewares/auth');
const { authLimiter, emailLimiter } = require('../middlewares/security');

// Rotas públicas com rate limit estrito contra força bruta e spam
router.post('/register', authLimiter, authController.register);
router.post('/login', authLimiter, authController.login);
router.post('/super-login', authLimiter, authController.superLogin);
router.post('/forgot-password', emailLimiter, authController.forgotPassword);
router.post('/reset-password', authLimiter, authController.resetPassword);

// Rotas protegidas
router.post('/change-password', authLimiter, authenticate, authController.changeInitialPassword);

module.exports = router;
