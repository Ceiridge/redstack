// A 2:1 multiplexer and a NOR: y = s ? b : a, z = ~(a | b).
module mux2(input a, input b, input s, output y, output z);
  assign y = s ? b : a;
  assign z = ~(a | b);
endmodule
