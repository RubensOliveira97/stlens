// | Operating modes of an input channel
// kind reported by CODESYS: VarGlobal
TYPE CHANNEL_MODE :
(
    UNCHANGED := 0,  // Keep the mode that was set before
    DIGITAL := 1,  // Digital input with analogue measurement. No diagnosis.
    VOLTAGE_10V := 3,  // Analogue voltage measurement 0-10 V.
    MONITOR := 16#7FFF  // Monitor
);
END_TYPE
