const holidayService = require('../services/holiday.service');
const asyncHandler = require('../utils/asyncHandler');

const listHolidays = asyncHandler(async (req, res) => {
    const data = await holidayService.listHolidays(req.query);
    res.json({
        success: true,
        data,
    });
});

const createHoliday = asyncHandler(async (req, res) => {
    const data = await holidayService.createHoliday(req.body, req.user?._id);
    res.status(201).json({
        success: true,
        message: 'Holiday created successfully',
        data,
    });
});

const updateHoliday = asyncHandler(async (req, res) => {
    const data = await holidayService.updateHoliday(req.params.id, req.body);
    res.json({
        success: true,
        message: 'Holiday updated successfully',
        data,
    });
});

const deleteHoliday = asyncHandler(async (req, res) => {
    await holidayService.deleteHoliday(req.params.id);
    res.json({
        success: true,
        message: 'Holiday deleted successfully',
    });
});

const seedVietnam = asyncHandler(async (req, res) => {
    const year = req.body?.year || new Date().getUTCFullYear();
    const data = await holidayService.seedVietnamHolidays(req.user?._id, year);
    res.json({
        success: true,
        message: 'Vietnam holidays seeded successfully',
        data,
    });
});

module.exports = {
    listHolidays,
    createHoliday,
    updateHoliday,
    deleteHoliday,
    seedVietnam,
};
