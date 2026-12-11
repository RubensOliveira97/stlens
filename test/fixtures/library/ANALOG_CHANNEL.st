// | Configures one input channel in digital or analogue mode.
// kind reported by CODESYS: FunctionBlock
FUNCTION_BLOCK AnalogChannel
VAR_INPUT
    xResetError : BOOL;
    uiChannel : UINT;
    eMode : CHANNEL_MODE := CHANNEL_MODE.UNCHANGED;
END_VAR
VAR_OUTPUT
    xError : BOOL;
    eDiagInfo : CommonTypes.DIAGNOSTIC_STATE;
    xValueDigital : BOOL;  // Logical state of the input signal.
    uiValueAnalogue : UINT;  // Measured value. | [mV] for voltage measurement modes
END_VAR
END_FUNCTION_BLOCK
