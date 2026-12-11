PROGRAM Main
VAR
    channelOne : AnalogChannel;
    busState : CAN_BUS_STATE;
    counter : INT;
END_VAR

channelOne(xResetError := FALSE, uiChannel := 1);
IF channelOne.xError THEN
    counter := counter + 1;
END_IF
END_PROGRAM
