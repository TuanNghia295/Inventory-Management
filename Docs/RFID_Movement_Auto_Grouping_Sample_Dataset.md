# Asset Dataset

  Asset ID   RFID Tag   Asset Name         Category
  ---------- ---------- ------------------ -----------
  A001       TAG0001    Camera Sony FX3    Camera
  A002       TAG0002    Camera Sony A7IV   Camera
  A003       TAG0003    Tripod Manfrotto   Accessory
  A004       TAG0004    LED Light Godox    Lighting
  A005       TAG0005    Wireless Mic DJI   Audio
  A006       TAG0006    Laptop Dell XPS    IT
  A007       TAG0007    Projector Epson    IT
  A008       TAG0008    Speaker JBL        Audio
  A009       TAG0009    HDMI Cable         Accessory
  A010       TAG0010    Monitor Dell 27    IT

------------------------------------------------------------------------

# Activity Types

-   Rental
-   Training
-   Maintenance
-   Internal Usage
-   Other

------------------------------------------------------------------------

# Sample Movement Logs

  Time       RFID Tag   Asset              Direction   Gate
  ---------- ---------- ------------------ ----------- --------
  08:00:01   TAG0001    Camera Sony FX3    OUT         Gate A
  08:00:05   TAG0003    Tripod Manfrotto   OUT         Gate A
  08:00:09   TAG0004    LED Light Godox    OUT         Gate A
  08:00:13   TAG0005    Wireless Mic DJI   OUT         Gate A
  08:01:45   TAG0006    Laptop Dell XPS    OUT         Gate A
  08:02:10   TAG0007    Projector Epson    OUT         Gate A
  09:45:20   TAG0002    Camera Sony A7IV   OUT         Gate B
  09:45:32   TAG0008    Speaker JBL        OUT         Gate B
  09:45:36   TAG0009    HDMI Cable         OUT         Gate B
  13:10:15   TAG0001    Camera Sony FX3    IN          Gate A
  13:10:20   TAG0003    Tripod Manfrotto   IN          Gate A
  13:10:27   TAG0004    LED Light Godox    IN          Gate A
  13:10:35   TAG0005    Wireless Mic DJI   IN          Gate A
  15:30:01   TAG0006    Laptop Dell XPS    IN          Gate A
  15:30:20   TAG0007    Projector Epson    IN          Gate A
  17:20:01   TAG0002    Camera Sony A7IV   IN          Gate B
  17:20:10   TAG0008    Speaker JBL        IN          Gate B
  17:20:14   TAG0009    HDMI Cable         IN          Gate B

------------------------------------------------------------------------

# Edge Case 1 - Duplicate Reads

  Time       RFID Tag   Asset             Direction   Gate
  ---------- ---------- ----------------- ----------- --------
  08:00:01   TAG0001    Camera Sony FX3   OUT         Gate A
  08:00:02   TAG0001    Camera Sony FX3   OUT         Gate A
  08:00:03   TAG0001    Camera Sony FX3   OUT         Gate A

**Question** - These logs are generated because the reader scans the
same RFID tag multiple times within a few seconds. - How would your
solution detect and handle duplicate reads?

------------------------------------------------------------------------

# Edge Case 2 - Missing IN Event

  Time       RFID Tag   Asset             Direction   Gate
  ---------- ---------- ----------------- ----------- --------
  10:30:00   TAG0010    Monitor Dell 27   OUT         Gate A

**Question** - The asset never returns to the warehouse on the same
day. - How should the system classify or manage this case?

------------------------------------------------------------------------

# Edge Case 3 - Late Join

  Time       RFID Tag   Asset              Direction   Gate
  ---------- ---------- ------------------ ----------- --------
  08:00:00   TAG0001    Camera Sony FX3    OUT         Gate A
  08:01:00   TAG0003    Tripod Manfrotto   OUT         Gate A
  08:32:00   TAG0009    HDMI Cable         OUT         Gate A

**Question** - Should HDMI Cable belong to the same activity as Camera
and Tripod? - Explain your grouping logic.

------------------------------------------------------------------------

# Edge Case 4 - Different Gates

  Time       RFID Tag   Asset              Direction   Gate
  ---------- ---------- ------------------ ----------- --------
  08:00:00   TAG0001    Camera Sony FX3    OUT         Gate A
  08:01:00   TAG0003    Tripod Manfrotto   OUT         Gate B

**Question** - Should these assets be grouped into the same activity? -
What additional information would help make the decision?

------------------------------------------------------------------------

# Edge Case 5 - Cross-day Activity

  Time             RFID Tag   Asset              Direction   Gate
  ---------------- ---------- ------------------ ----------- --------
  Day 1 17:45:00   TAG0002    Camera Sony A7IV   OUT         Gate A
  Day 2 08:15:00   TAG0002    Camera Sony A7IV   IN          Gate A

**Question** - How would your solution handle activities spanning
multiple days?

------------------------------------------------------------------------

# Expected Output (Example)

Instead of displaying hundreds of movement logs:

-   500 Movement Logs

The system should automatically suggest:

## Activity #1

-   Type: Rental
-   Confidence: 96%
-   Assets:
    -   Camera Sony FX3
    -   Tripod Manfrotto
    -   LED Light Godox
    -   Wireless Mic DJI

## Activity #2

-   Type: Internal Usage
-   Confidence: 89%
-   Assets:
    -   Laptop Dell XPS
    -   Projector Epson

## Activity #3

-   Type: Training
-   Confidence: 92%
-   Assets:
    -   Camera Sony A7IV
    -   Speaker JBL
    -   HDMI Cable

The operator should only need to: - Review - Confirm - Edit (if
necessary)
