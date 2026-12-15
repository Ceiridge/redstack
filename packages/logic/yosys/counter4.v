// A 4-bit counter: q counts up on every rising edge of clk (wraps from 15 to 0).
module counter4(input clk, output reg [3:0] q);
  always @(posedge clk) q <= q + 1;
endmodule
