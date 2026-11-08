const express = require('express');
const holidayController = require('../controllers/holiday.controller');
const { MANAGEMENT_ROLES } = require('../constants/roles');
const { authenticate, authorize } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(authenticate);

router.get('/', holidayController.listHolidays);
router.post('/', authorize(...MANAGEMENT_ROLES), holidayController.createHoliday);
router.post('/seed-vietnam', authorize(...MANAGEMENT_ROLES), holidayController.seedVietnam);
router.put('/:id', authorize(...MANAGEMENT_ROLES), holidayController.updateHoliday);
router.delete('/:id', authorize(...MANAGEMENT_ROLES), holidayController.deleteHoliday);

module.exports = router;
