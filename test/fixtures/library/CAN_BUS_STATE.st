// | Provides information about a CAN interface
// kind reported by CODESYS: Type
TYPE CAN_BUS_STATE :
STRUCT
    uiBaudRate : UINT;  // The selected baudrate
    aData : ARRAY [0..7] OF USINT;
END_STRUCT
END_TYPE
