const express = require('express');
const router = express.Router();
const { syncEmployees, updateFaceEmbedding } = require('../controllers/sync.controller');
const { verifySyncSecret, verifyDirectorySync } = require('../middlewares/syncAuth.middleware');

router.post('/employees', verifyDirectorySync, syncEmployees);
router.put('/face/:id', verifySyncSecret, updateFaceEmbedding);

module.exports = router;
