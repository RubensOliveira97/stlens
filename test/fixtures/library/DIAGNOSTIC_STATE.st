// | Result values of a block. | Use the name, not the number.
// kind reported by CODESYS: VarGlobal
TYPE DIAGNOSTIC_STATE :
(
    INACTIVE := 0,  // Block is inactive.
    DONE := 1,  // Block finished successfully.
    OPEN_CIRCUIT := 5  // Open circuit detected.
);
END_TYPE
