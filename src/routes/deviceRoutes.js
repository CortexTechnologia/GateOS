const express = require('express');
const router = express.Router();
const deviceController = require('../controllers/deviceController');
const { authenticate, isAdmin, checkSubscription } = require('../middlewares/auth');
const { gateActionLimiter } = require('../middlewares/security');

router.use(authenticate);

router.get('/', deviceController.listarDispositivos);
router.post('/', isAdmin, deviceController.cadastrarDispositivo);

router.post('/:sn/open', gateActionLimiter, checkSubscription, deviceController.abrirPortao);
router.get('/:sn/logs', isAdmin, deviceController.verLogs);

module.exports = router;
